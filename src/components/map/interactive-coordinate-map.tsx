/* eslint-disable no-unused-vars */
import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import DeckGL from "@deck.gl/react";
import {
  BitmapLayer,
  ColumnLayer,
  ScatterplotLayer,
  TextLayer,
} from "@deck.gl/layers";
import { MVTLayer, TileLayer } from "@deck.gl/geo-layers";
import { FlyToInterpolator } from "@deck.gl/core";
import { initializeSpectorJS } from "@luma.gl/webgl/debug";
import { XIcon } from "lucide-react";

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
}

export interface InitialMapCenter {
  lat: number;
  lng: number;
  zoom?: number;
}

export interface InteractiveCoordinateMapProps {
  items: MapCoordinateItem[];
  initialCenter?: InitialMapCenter;
  onSelectItem?: (item: MapCoordinateItem | null) => void;
  renderDetailCard?: (
    item: MapCoordinateItem,
    onClose: () => void,
  ) => ReactNode;
  height?: number | string;
}

interface CameraViewState {
  longitude: number;
  latitude: number;
  zoom: number;
  pitch: number;
  bearing: number;
  transitionDuration?: number;
  transitionInterpolator?: FlyToInterpolator;
}

interface HoverInfo {
  x: number;
  y: number;
  item: MapCoordinateItem;
}

const ZOOM_3D_START = 13;
const ZOOM_3D_END = 16;

const CATEGORY_COLORS: Record<string, [number, number, number]> = {
  active: [45, 212, 191],
  warning: [251, 146, 60],
  idle: [148, 163, 184],
};

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(Math.max(value, minimum), maximum);
}

export default function InteractiveCoordinateMap({
  items,
  initialCenter = { lat: 10.8231, lng: 106.6297, zoom: 11 },
  onSelectItem,
  renderDetailCard,
  height = 500,
}: InteractiveCoordinateMapProps) {
  const [viewState, setViewState] = useState<CameraViewState>({
    longitude: initialCenter.lng,
    latitude: initialCenter.lat,
    zoom: initialCenter.zoom ?? 11,
    pitch: 0,
    bearing: 0,
  });
  const [selectedItem, setSelectedItem] = useState<MapCoordinateItem | null>(
    null,
  );
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);

  const zoomScale = clamp(
    (viewState.zoom - ZOOM_3D_START) / (ZOOM_3D_END - ZOOM_3D_START),
    0,
    1,
  );

  const closeSelection = () => {
    setSelectedItem(null);
    onSelectItem?.(null);
  };

  const selectItem = (item: MapCoordinateItem) => {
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
  };

  const layers = useMemo(() => {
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

    const markerLayer = new ScatterplotLayer<MapCoordinateItem>({
      id: "coordinate-markers",
      data: items,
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
      data: items,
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
      data: items,
      getPosition: (item) => [item.lng, item.lat, item.value * zoomScale + 12],
      getText: (item) => item.title,
      getSize: 12,
      getColor: [30, 41, 59, labelAlpha],
      sizeUnits: "pixels",
      pickable: false,
      billboard: true,
    });

    return [basemapLayer, buildingsLayer, markerLayer, columnLayer, textLayer];
  }, [items, viewState.zoom, zoomScale]);

  return (
    <div
      className="relative w-full overflow-hidden rounded-xl border border-accent/20 bg-muted shadow-lg"
      style={{ height: typeof height === "number" ? `${height}px` : height }}
    >
      <DeckGL
        controller
        viewState={viewState}
        onViewStateChange={({ viewState: nextViewState }) => {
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
            pitch: next.transitionDuration ? manualPitch : autoPitch,
            longitude: next.longitude,
            latitude: next.latitude,
            bearing: next.bearing,
          });
        }}
        onHover={(info) => {
          const item = info.object as MapCoordinateItem | undefined;
          if (item) {
            setHoverInfo({ x: info.x, y: info.y, item });
          } else {
            setHoverInfo(null);
          }
        }}
        onClick={(info) => {
          const item = info.object as MapCoordinateItem | undefined;
          if (item) {
            selectItem(item);
          }
        }}
        layers={layers}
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
}
