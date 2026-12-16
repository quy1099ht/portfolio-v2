/* eslint-disable no-unused-vars */
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import DeckGL from "@deck.gl/react";
import {
  BitmapLayer,
  ColumnLayer,
  GeoJsonLayer,
  IconLayer,
  PathLayer,
  PolygonLayer,
  ScatterplotLayer,
  TextLayer,
} from "@deck.gl/layers";
import { MVTLayer, TileLayer } from "@deck.gl/geo-layers";
import {
  FlyToInterpolator,
  LinearInterpolator,
  WebMercatorViewport,
} from "@deck.gl/core";
import { ScenegraphLayer } from "deck.gl";
import { initializeSpectorJS } from "@luma.gl/webgl/debug";
import { XIcon } from "lucide-react";
import type { Feature, FeatureCollection } from "geojson";

// Ensure luma.gl's optional Spector hook is present without loading its script.
initializeSpectorJS({ debugSpectorJS: false });

export type MarkerCategory = "active" | "warning" | "idle" | string;

export interface MapCoordinateItem {
  id: string;
  title: string;
  lat: number;
  lng: number;
  value: number;
  category: MarkerCategory;
  notes?: string;
  metadata?: Record<string, string | number | boolean>;
  landAreaSqm?: number;
  landBoundary?: MapCoordinate[];
  footprint?: MapCoordinate[];
  buildingHeight?: number;
}

export interface InitialMapCenter {
  lat: number;
  lng: number;
  zoom?: number;
}

export type MapCoordinate = [number, number];

export interface DrivingRouteOverlay {
  coordinates: MapCoordinate[];
  start: MapCoordinate;
  end: MapCoordinate;
}

export interface MovingTruckPosition {
  longitude: number;
  latitude: number;
  bearing: number;
}

export interface InteractiveCoordinateMapProps {
  items: MapCoordinateItem[];
  initialCenter?: InitialMapCenter;
  route?: DrivingRouteOverlay | null;
  truckPosition?: MovingTruckPosition | null;
  followTruck?: boolean;
  onTruckError?: (error: Error) => void;
  onSelectItem?: (item: MapCoordinateItem | null) => void;
  renderDetailCard?: (
    item: MapCoordinateItem,
    onClose: () => void,
  ) => ReactNode;
  height?: number | string;
}

export interface InteractiveCoordinateMapHandle {
  focusItem: (itemId: string) => void;
}

interface CameraViewState {
  longitude: number;
  latitude: number;
  zoom: number;
  pitch: number;
  bearing: number;
  transitionDuration?: number;
  transitionInterpolator?: FlyToInterpolator | LinearInterpolator;
}

interface HoverInfo {
  x: number;
  y: number;
  item: MapCoordinateItem;
}

interface RouteEndpoint {
  label: string;
  position: MapCoordinate;
  color: [number, number, number];
}

interface ParcelPlanningRecord {
  objectId: string | number;
  data: Record<string, unknown>[] | Record<string, unknown>;
  [key: string]: unknown;
}

const ZOOM_3D_START = 13;
const ZOOM_3D_END = 16;
const FOLLOW_ZOOM_INCREMENT = 3;
const FOLLOW_ZOOM_MAX = 19;
const FOLLOW_ZOOM_DURATION = 1200;
const FOLLOW_TRACKING_PITCH = 50;

const CATEGORY_COLORS: Record<string, [number, number, number]> = {
  active: [45, 212, 191],
  warning: [251, 146, 60],
  idle: [148, 163, 184],
};

const LISTING_HOUSE_ICON = {
  url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="80" viewBox="0 0 64 80"><path d="M32 3C16 3 4 15 4 30c0 20 28 47 28 47s28-27 28-47C60 15 48 3 32 3Z" fill="#ef4444" stroke="#fff" stroke-width="4"/><path d="m16 31 16-14 16 14v19H16z" fill="#fff"/><path d="M27 50V37h10v13" fill="none" stroke="#ef4444" stroke-width="3"/></svg>',
  )}`,
  width: 64,
  height: 80,
  anchorY: 78,
};

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(Math.max(value, minimum), maximum);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isParcelPlanningRecord(value: unknown): value is ParcelPlanningRecord {
  return (
    isRecord(value) &&
    (typeof value.objectId === "string" ||
      typeof value.objectId === "number") &&
    (Array.isArray(value.data)
      ? value.data.every(isRecord)
      : isRecord(value.data))
  );
}

function getParcelPlanningCode(record: ParcelPlanningRecord) {
  if (!Array.isArray(record.data)) return null;

  const planTypes = record.data.map((entry) => String(entry.loaiQuyHoach));
  if (planTypes.includes("20")) return "20";
  if (planTypes.includes("10")) return "10";
  return null;
}

function parseParcelPlanningData(text: string) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) {
    throw new Error("Parcel planning data contains no records.");
  }

  const records = new Map<string, ParcelPlanningRecord>();
  lines.forEach((line, index) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Invalid JSON syntax.";
      throw new Error(`Invalid planning data on line ${index + 1}: ${message}`);
    }

    if (!isParcelPlanningRecord(parsed)) {
      throw new Error(
        `Invalid planning data record on line ${
          index + 1
        }: expected objectId and data.`,
      );
    }

    const key = String(parsed.objectId);
    if (records.has(key)) {
      throw new Error(`Duplicate planning data objectId: ${key}.`);
    }
    records.set(key, parsed);
  });

  return records;
}

const InteractiveCoordinateMap = forwardRef<
  InteractiveCoordinateMapHandle,
  InteractiveCoordinateMapProps
>(function InteractiveCoordinateMap(
  {
    items,
    initialCenter = { lat: 10.8231, lng: 106.6297, zoom: 11 },
    route = null,
    truckPosition = null,
    followTruck = false,
    onTruckError,
    onSelectItem,
    renderDetailCard,
    height = 500,
  },
  ref,
) {
  const [viewState, setViewState] = useState<CameraViewState>({
    longitude: initialCenter.lng,
    latitude: initialCenter.lat,
    zoom: initialCenter.zoom ?? 11,
    pitch: (initialCenter.zoom ?? 11) >= ZOOM_3D_START ? 45 : 0,
    bearing: 0,
  });
  const [selectedItem, setSelectedItem] = useState<MapCoordinateItem | null>(
    null,
  );
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);
  const [parcelData, setParcelData] = useState<FeatureCollection | null>(null);
  const [parcelLoading, setParcelLoading] = useState(true);
  const [parcelLoadError, setParcelLoadError] = useState<string | null>(null);
  const [showParcelLayer, setShowParcelLayer] = useState(true);
  const [parcelPlanningRecords, setParcelPlanningRecords] = useState<Map<
    string,
    ParcelPlanningRecord
  > | null>(null);
  const [planningLoading, setPlanningLoading] = useState(true);
  const [planningLoadError, setPlanningLoadError] = useState<string | null>(
    null,
  );
  const [showPlanningLayer, setShowPlanningLayer] = useState(true);
  const hasStartedFollowZoom = useRef(false);
  const hasManualCameraHeading = useRef(false);
  const followZoomTimeout = useRef<number | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    const loadParcelData = async () => {
      try {
        const response = await fetch("/geojson/parcels.geojson", {
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`Parcel data request failed (${response.status}).`);
        }

        const data = (await response.json()) as FeatureCollection;
        if (data.type !== "FeatureCollection") {
          throw new Error("Parcel data is not a GeoJSON FeatureCollection.");
        }

        setParcelData(data);
      } catch (error) {
        if (controller.signal.aborted) return;
        setParcelLoadError(
          error instanceof Error ? error.message : "Unknown loading error.",
        );
      } finally {
        if (!controller.signal.aborted) setParcelLoading(false);
      }
    };

    void loadParcelData();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    const loadParcelPlanningData = async () => {
      try {
        const response = await fetch("/geojson/results.jsonl", {
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(
            `Parcel planning data request failed (${response.status}).`,
          );
        }

        const data = await response.text();
        setParcelPlanningRecords(parseParcelPlanningData(data));
      } catch (error) {
        if (controller.signal.aborted) return;
        setPlanningLoadError(
          error instanceof Error ? error.message : "Unknown loading error.",
        );
      } finally {
        if (!controller.signal.aborted) setPlanningLoading(false);
      }
    };

    void loadParcelPlanningData();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!route || route.coordinates.length < 2) return;

    const longitudes = route.coordinates.map(([longitude]) => longitude);
    const latitudes = route.coordinates.map(([, latitude]) => latitude);
    const width = 1000;
    const height = 600;
    const viewport = new WebMercatorViewport({ width, height }).fitBounds(
      [
        [Math.min(...longitudes), Math.min(...latitudes)],
        [Math.max(...longitudes), Math.max(...latitudes)],
      ],
      { width, height, padding: 80, maxZoom: 15 },
    );

    setViewState((current) => ({
      ...current,
      longitude: viewport.longitude,
      latitude: viewport.latitude,
      zoom: viewport.zoom,
      pitch: clamp(
        ((viewport.zoom - ZOOM_3D_START) / (ZOOM_3D_END - ZOOM_3D_START)) * 50,
        0,
        50,
      ),
      bearing: 0,
      transitionDuration: 0,
      transitionInterpolator: undefined,
    }));
  }, [route]);

  useEffect(() => {
    if (!followTruck) {
      // hasStartedFollowZoom.current = false;
      hasManualCameraHeading.current = false;
      if (followZoomTimeout.current !== null) {
        window.clearTimeout(followZoomTimeout.current);
        followZoomTimeout.current = null;
        setViewState((current) => ({
          ...current,
          transitionDuration: undefined,
          transitionInterpolator: undefined,
        }));
      }
      return;
    }
    if (!truckPosition) return;

    const shouldZoomIn = !hasStartedFollowZoom.current;
    hasStartedFollowZoom.current = true;

    setViewState((current) => ({
      ...current,
      longitude: truckPosition.longitude,
      latitude: truckPosition.latitude,
      zoom: shouldZoomIn
        ? Math.max(
            current.zoom,
            Math.max(current.zoom + FOLLOW_ZOOM_INCREMENT, FOLLOW_ZOOM_MAX),
          )
        : current.zoom,
      pitch: shouldZoomIn
        ? Math.max(current.pitch, FOLLOW_TRACKING_PITCH)
        : current.pitch,
      bearing: hasManualCameraHeading.current
        ? current.bearing
        : truckPosition.bearing,
      ...(shouldZoomIn
        ? {
            transitionDuration: FOLLOW_ZOOM_DURATION,
            transitionInterpolator: new LinearInterpolator(["zoom", "pitch"]),
          }
        : {}),
    }));

    if (shouldZoomIn) {
      followZoomTimeout.current = window.setTimeout(() => {
        setViewState((current) => ({
          ...current,
          transitionDuration: undefined,
          transitionInterpolator: undefined,
        }));
        followZoomTimeout.current = null;
      }, FOLLOW_ZOOM_DURATION);
    }
  }, [followTruck, truckPosition]);

  useEffect(
    () => () => {
      if (followZoomTimeout.current !== null) {
        window.clearTimeout(followZoomTimeout.current);
      }
    },
    [],
  );

  const zoomScale = clamp(
    (viewState.zoom - ZOOM_3D_START) / (ZOOM_3D_END - ZOOM_3D_START),
    0,
    1,
  );

  const closeSelection = () => {
    setSelectedItem(null);
    onSelectItem?.(null);
  };

  const selectItem = useCallback(
    (item: MapCoordinateItem) => {
      setSelectedItem(item);
      onSelectItem?.(item);
      setViewState((current) => ({
        ...current,
        longitude: item.lng,
        latitude: item.lat,
        zoom: Math.max(current.zoom, 14),
        pitch: 50,
        bearing: current.bearing,
        transitionDuration: 1000,
        transitionInterpolator: new FlyToInterpolator(),
      }));
    },
    [onSelectItem],
  );

  useImperativeHandle(
    ref,
    () => ({
      focusItem: (itemId) => {
        const item = items.find((candidate) => candidate.id === itemId);
        if (item) selectItem(item);
      },
    }),
    [items, selectItem],
  );

  const layers = useMemo(() => {
    const standardItems = items.filter(
      (item) => !item.footprint && !item.landBoundary,
    );
    const landItems = items.filter((item) => item.landBoundary);
    const buildingItems = items.filter((item) => item.footprint);
    const basemapLayer = new TileLayer({
      id: "openstreetmap-basemap",
      data: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      minZoom: 0,
      maxZoom: 19,
      tileSize: 256,
      renderSubLayers: (props) => {
        const [[west, south], [east, north]] = props.tile.boundingBox;

        return new BitmapLayer(props, {
          data: undefined,
          image: props.data,
          bounds: [west, south, east, north],
        });
      },
    });

    const parcelLayer =
      showParcelLayer && parcelData
        ? new GeoJsonLayer({
            id: "parcel-boundaries",
            data: parcelData,
            filled: true,
            stroked: true,
            getFillColor: [148, 163, 184, 38],
            getLineColor: [234, 179, 8, 190],
            lineWidthUnits: "pixels",
            lineWidthMinPixels: 1,
            pickable: true,
          })
        : null;

    const parcelPlanningLayer =
      showPlanningLayer && parcelData && parcelPlanningRecords
        ? new GeoJsonLayer({
            id: "parcel-planning-overlay",
            data: parcelData.features.filter((feature) => {
              const objectId = feature.properties?.OBJECTID;
              if (objectId === undefined || objectId === null) return false;
              const record = parcelPlanningRecords.get(String(objectId));
              return (
                record !== undefined && getParcelPlanningCode(record) !== null
              );
            }),
            filled: true,
            stroked: false,
            getFillColor: (feature) => {
              const objectId = feature.properties?.OBJECTID;
              const record =
                objectId === undefined || objectId === null
                  ? undefined
                  : parcelPlanningRecords.get(String(objectId));
              const planCode = record ? getParcelPlanningCode(record) : null;

              if (planCode === "20") return [168, 85, 247, 110];
              if (planCode === "10") return [59, 130, 246, 110];
              return [148, 163, 184, 70];
            },
            pickable: false,
          })
        : null;

    const buildingsLayer = new MVTLayer({
      id: "openfreemap-buildings",
      data: "https://tiles.openfreemap.org/planet",
      minZoom: ZOOM_3D_START,
      maxZoom: 14,
      extruded: true,
      wireframe: true,
      getElevation: (feature) =>
        feature.properties.layerName === "building"
          ? Number(feature.properties.render_height ?? 9) * zoomScale
          : 0,
      getFillColor: (feature) =>
        feature.properties.layerName === "building"
          ? [59, 130, 120, 230]
          : [0, 0, 0, 0],
      getLineColor: (feature) =>
        feature.properties.layerName === "building"
          ? [31, 75, 70, 255]
          : [0, 0, 0, 0],
      lineWidthMinPixels: 1,
      pickable: false,
      updateTriggers: {
        getElevation: [zoomScale],
      },
    });

    const propertyLandLayer = new PolygonLayer<MapCoordinateItem>({
      id: "property-land-boundaries",
      data: landItems,
      getPolygon: (item) => item.landBoundary ?? [],
      getFillColor: [239, 68, 68, 45],
      getLineColor: [239, 68, 68, 255],
      lineWidthMinPixels: 3,
      filled: true,
      stroked: true,
      pickable: false,
    });

    const markerLayer = new ScatterplotLayer<MapCoordinateItem>({
      id: "coordinate-markers",
      data: standardItems,
      getPosition: (item) => [item.lng, item.lat],
      getFillColor: (item) =>
        CATEGORY_COLORS[item.category] ?? CATEGORY_COLORS.active,
      getLineColor: [255, 255, 255, 220],
      getRadius: 24,
      radiusUnits: "meters",
      lineWidthUnits: "pixels",
      lineWidthMinPixels: 1,
      stroked: true,
      filled: true,
      pickable: true,
    });

    const columnLayer = new ColumnLayer<MapCoordinateItem>({
      id: "coordinate-columns",
      data: standardItems,
      getPosition: (item) => [item.lng, item.lat],
      getElevation: (item) => item.value * zoomScale,
      getFillColor: (item) =>
        CATEGORY_COLORS[item.category] ?? CATEGORY_COLORS.active,
      getLineColor: [255, 255, 255, 180],
      diskResolution: 32,
      radius: 45,
      elevationScale: 1,
      extruded: true,
      pickable: true,
      lineWidthMinPixels: 1,
      updateTriggers: {
        getElevation: [zoomScale],
      },
    });

    const labelAlpha = clamp(
      ((viewState.zoom - ZOOM_3D_START - 1) / 2) * 255,
      0,
      255,
    );
    const textLayer = new TextLayer<MapCoordinateItem>({
      id: "coordinate-labels",
      data: standardItems,
      getPosition: (item) => [item.lng, item.lat, item.value * zoomScale + 12],
      getText: (item) => item.title,
      getSize: 12,
      getColor: [30, 41, 59, labelAlpha],
      sizeUnits: "pixels",
      pickable: false,
      billboard: true,
    });

    const customBuildingsLayer = new PolygonLayer<MapCoordinateItem>({
      id: "custom-buildings",
      data: buildingItems,
      getPolygon: (item) => item.footprint ?? [],
      getElevation: (item) => (item.buildingHeight ?? 8) * zoomScale,
      getFillColor: [59, 130, 120, 255],
      getLineColor: [31, 75, 70, 255],
      lineWidthMinPixels: 1,
      extruded: true,
      wireframe: true,
      pickable: true,
      updateTriggers: {
        getElevation: [zoomScale],
      },
    });

    const listingHouseMarkerLayer = new IconLayer<MapCoordinateItem>({
      id: "listing-house-marker",
      data: buildingItems,
      getIcon: () => LISTING_HOUSE_ICON,
      getPosition: (item) => [
        item.lng,
        item.lat,
        (item.buildingHeight ?? 8) * zoomScale + 1,
      ],
      getSize: 36,
      sizeUnits: "pixels",
      pickable: true,
    });

    return [
      basemapLayer,
      ...(parcelLayer ? [parcelLayer] : []),
      ...(parcelPlanningLayer ? [parcelPlanningLayer] : []),
      buildingsLayer,
      propertyLandLayer,
      markerLayer,
      columnLayer,
      textLayer,
      customBuildingsLayer,
      listingHouseMarkerLayer,
    ];
  }, [
    items,
    parcelData,
    parcelPlanningRecords,
    showParcelLayer,
    showPlanningLayer,
    viewState.zoom,
    zoomScale,
  ]);

  const routeLayers = useMemo(() => {
    if (!route) return [];

    const endpoints: RouteEndpoint[] = [
      { label: "Start", position: route.start, color: [16, 185, 129] },
      { label: "Finish", position: route.end, color: [239, 68, 68] },
    ];

    return [
      new PathLayer<DrivingRouteOverlay>({
        id: "driving-route",
        data: [route],
        getPath: (routeData) => routeData.coordinates,
        getColor: [37, 99, 235, 255],
        getWidth: 5,
        widthUnits: "pixels",
        widthMinPixels: 3,
        capRounded: true,
        jointRounded: true,
        pickable: false,
      }),
      new ScatterplotLayer<RouteEndpoint>({
        id: "driving-route-endpoints",
        data: endpoints,
        getPosition: (endpoint) => endpoint.position,
        getFillColor: (endpoint) => endpoint.color,
        getLineColor: [255, 255, 255, 255],
        getRadius: 55,
        radiusUnits: "meters",
        lineWidthUnits: "pixels",
        lineWidthMinPixels: 2,
        stroked: true,
        filled: true,
        pickable: false,
      }),
      new TextLayer<RouteEndpoint>({
        id: "driving-route-labels",
        data: endpoints,
        getPosition: (endpoint) => [
          endpoint.position[0],
          endpoint.position[1],
          8,
        ],
        getText: (endpoint) => endpoint.label,
        getSize: 13,
        getColor: [255, 255, 255, 255],
        getBackgroundColor: [15, 23, 42, 220],
        background: true,
        backgroundPadding: [4, 2],
        sizeUnits: "pixels",
        pickable: false,
        billboard: true,
      }),
    ];
  }, [route]);

  const truckLayer = useMemo(
    () =>
      truckPosition
        ? new ScenegraphLayer<MovingTruckPosition>({
            id: "driving-truck",
            data: [truckPosition],
            scenegraph: "/3D%20Objects/low_poly_truck/scene.gltf",
            getPosition: (truck) => [truck.longitude, truck.latitude, 0.5],
            getOrientation: (truck) => [0, 180 - truck.bearing, 90],
            getColor: [255, 255, 255, 255],
            _lighting: "pbr",
            sizeScale: 2,
            pickable: false,
            onError: onTruckError,
          })
        : null,
    [onTruckError, truckPosition],
  );

  return (
    <div
      className="relative w-full overflow-hidden rounded-xl border border-accent/20 bg-muted shadow-lg"
      style={{ height: typeof height === "number" ? `${height}px` : height }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div className="absolute left-3 top-3 z-20 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-2">
        <button
          type="button"
          aria-pressed={showParcelLayer}
          onClick={() => setShowParcelLayer((visible) => !visible)}
          className="rounded-md border border-border bg-background/95 px-3 py-2 text-sm font-medium text-foreground shadow transition-colors hover:bg-muted"
        >
          {showParcelLayer ? "Hide parcels" : "Show parcels"}
        </button>
        <button
          type="button"
          aria-pressed={showPlanningLayer}
          onClick={() => setShowPlanningLayer((visible) => !visible)}
          className="rounded-md border border-border bg-background/95 px-3 py-2 text-sm font-medium text-foreground shadow transition-colors hover:bg-muted"
        >
          {showPlanningLayer ? "Hide planning" : "Show planning"}
        </button>
        <div
          aria-label="Planning layer legend"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-background/95 px-2 py-1.5 text-xs text-foreground shadow"
        >
          <span className="flex items-center gap-1">
            <span className="h-3 w-3 rounded-sm bg-blue-500" />
            General plan
          </span>
          <span className="flex items-center gap-1">
            <span className="h-3 w-3 rounded-sm bg-purple-500" />
            Area plan
          </span>
          <span className="flex items-center gap-1">
            <span className="h-3 w-3 rounded-sm bg-slate-400" />
            No plan data
          </span>
        </div>
        {parcelLoading && (
          <span
            role="status"
            className="rounded-md bg-background/95 px-2 py-1 text-xs text-muted-foreground shadow"
          >
            Loading parcels…
          </span>
        )}
        {planningLoading && (
          <span
            role="status"
            className="rounded-md bg-background/95 px-2 py-1 text-xs text-muted-foreground shadow"
          >
            Loading planning…
          </span>
        )}
        {parcelLoadError && (
          <span
            role="alert"
            className="rounded-md bg-background/95 px-2 py-1 text-xs text-destructive shadow"
          >
            Could not load parcels: {parcelLoadError}
          </span>
        )}
        {planningLoadError && (
          <span
            role="alert"
            className="rounded-md bg-background/95 px-2 py-1 text-xs text-destructive shadow"
          >
            Could not load planning data: {planningLoadError}
          </span>
        )}
      </div>

      <DeckGL
        controller
        viewState={viewState}
        onViewStateChange={({ viewState: nextViewState, interactionState }) => {
          if (
            followTruck &&
            interactionState.isDragging &&
            interactionState.isRotating
          ) {
            hasManualCameraHeading.current = true;
          }

          const next = nextViewState as CameraViewState;
          const nextZoom = next.zoom;
          const manualPitch = next.pitch;
          const autoPitch = clamp(
            ((nextZoom - ZOOM_3D_START) / (ZOOM_3D_END - ZOOM_3D_START)) * 50,
            0,
            50,
          );

          setViewState({
            ...next,
            pitch:
              followTruck || next.transitionDuration ? manualPitch : autoPitch,
            longitude: next.longitude,
            latitude: next.latitude,
            bearing: next.bearing,
          });
        }}
        onHover={(info) => {
          if (
            info.object &&
            typeof info.object === "object" &&
            "type" in info.object &&
            info.object.type === "Feature"
          ) {
            setHoverInfo(null);
            return;
          }

          const item = info.object as MapCoordinateItem | undefined;
          if (item) {
            setHoverInfo({ x: info.x, y: info.y, item });
          } else {
            setHoverInfo(null);
          }
        }}
        onClick={(info) => {
          if (
            info.object &&
            typeof info.object === "object" &&
            "type" in info.object &&
            info.object.type === "Feature"
          ) {
            const feature = info.object as Feature;
            console.log(
              "Selected parcel OBJECTID:",
              feature.properties?.OBJECTID,
            );
            console.log("Selected parcel feature:", feature);
            const objectId = feature.properties?.OBJECTID;
            const planningRecord =
              objectId === undefined || objectId === null
                ? undefined
                : parcelPlanningRecords?.get(String(objectId));
            console.log(
              "Selected parcel planning data:",
              planningRecord ?? "No planning data found for this parcel.",
            );
            return;
          }

          const item = info.object as MapCoordinateItem | undefined;
          if (item) {
            selectItem(item);
          }
        }}
        layers={[
          ...layers,
          ...routeLayers,
          ...(truckLayer ? [truckLayer] : []),
        ]}
      >
        <div className="pointer-events-none absolute inset-0" />
      </DeckGL>

      <div className="absolute bottom-1 right-2 z-10 rounded bg-background/80 px-1.5 py-0.5 text-[10px] text-muted-foreground">
        <a href="https://openfreemap.org/" target="_blank" rel="noreferrer">
          OpenFreeMap
        </a>
        {" · "}
        <a href="https://openmaptiles.org/" target="_blank" rel="noreferrer">
          © OpenMapTiles
        </a>
        {" · "}
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noreferrer"
        >
          © OpenStreetMap
        </a>
      </div>

      {hoverInfo && (
        <div
          className="min-w-36 pointer-events-none absolute z-20 rounded-md border border-border bg-background px-3 py-2 text-xs shadow-xl"
          style={{
            left: hoverInfo.x + 12,
            top: hoverInfo.y + 12,
          }}
        >
          <div className="font-semibold text-foreground">
            {hoverInfo.item.title}
          </div>
          <div className="mt-1 text-muted-foreground">
            {hoverInfo.item.category} · {hoverInfo.item.value}
          </div>
        </div>
      )}

      {selectedItem &&
        (renderDetailCard ? (
          <div className="absolute bottom-4 left-4 z-30 max-w-sm">
            {renderDetailCard(selectedItem, closeSelection)}
          </div>
        ) : (
          <aside className="absolute bottom-4 left-4 z-30 w-[calc(100%-2rem)] max-w-sm rounded-lg border border-border bg-background/95 p-4 shadow-xl backdrop-blur-md">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-semibold text-foreground">
                  {selectedItem.title}
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {selectedItem.category}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close detail card"
                onClick={closeSelection}
                className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            {selectedItem.notes && (
              <p className="mt-3 text-sm text-foreground">
                {selectedItem.notes}
              </p>
            )}
            <div className="mt-3 text-xs text-muted-foreground">
              {selectedItem.lat.toFixed(5)}, {selectedItem.lng.toFixed(5)}
            </div>
            {selectedItem.landAreaSqm !== undefined && (
              <div className="mt-3 rounded-md border border-accent/30 bg-accent/10 p-2 text-sm">
                <span className="text-muted-foreground">Land area</span>
                <span className="ml-2 font-semibold text-foreground">
                  {selectedItem.landAreaSqm.toLocaleString()} m²
                </span>
              </div>
            )}
            {selectedItem.metadata && (
              <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                {Object.entries(selectedItem.metadata).map(([key, value]) => (
                  <div
                    key={key}
                    className="rounded-md border border-border p-2"
                  >
                    <dt className="text-muted-foreground">{key}</dt>
                    <dd className="mt-1 font-medium text-foreground">
                      {String(value)}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </aside>
        ))}
    </div>
  );
});

export default InteractiveCoordinateMap;
