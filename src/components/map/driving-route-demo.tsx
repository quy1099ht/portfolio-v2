import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, FormEvent, SetStateAction } from "react";

import InteractiveCoordinateMap from "@/components/map/interactive-coordinate-map";
import type {
  DrivingRouteOverlay,
  MapCoordinate,
  MovingTruckPosition,
  InteractiveCoordinateMapHandle,
} from "@/components/map/interactive-coordinate-map";
import { houseListings } from "@/data/houseListings";

interface RouteStep {
  instruction: string;
  distance: number;
}

interface DrivingRoute extends DrivingRouteOverlay {
  distance: number;
  duration: number;
  steps: RouteStep[];
  cumulativeDistances: number[];
  totalDistance: number;
}

type PlaybackState = "idle" | "playing" | "paused" | "complete";

const ROUTING_URL = "https://router.project-osrm.org/route/v1/driving";
const EARTH_RADIUS_METERS = 6_371_000;

const PRESET_ROUTES = [
  {
    label: "City Centre to Landmark 81",
    startLatitude: "10.775",
    startLongitude: "106.701",
    endLatitude: "10.795",
    endLongitude: "106.7218",
  },
  {
    label: "City Centre to Tan Son Nhat Airport",
    startLatitude: "10.775",
    startLongitude: "106.701",
    endLatitude: "10.8188",
    endLongitude: "106.652",
  },
  {
    label: "City Centre to Crescent Mall",
    startLatitude: "10.775",
    startLongitude: "106.701",
    endLatitude: "10.7295",
    endLongitude: "106.7188",
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseCoordinate(value: unknown): MapCoordinate | null {
  if (
    !Array.isArray(value) ||
    typeof value[0] !== "number" ||
    typeof value[1] !== "number" ||
    !Number.isFinite(value[0]) ||
    !Number.isFinite(value[1])
  ) {
    return null;
  }

  return [value[0], value[1]];
}

function distanceBetween(first: MapCoordinate, second: MapCoordinate) {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitudeDifference = toRadians(second[1] - first[1]);
  const longitudeDifference = toRadians(second[0] - first[0]);
  const firstLatitude = toRadians(first[1]);
  const secondLatitude = toRadians(second[1]);
  const haversine =
    Math.sin(latitudeDifference / 2) ** 2 +
    Math.cos(firstLatitude) *
      Math.cos(secondLatitude) *
      Math.sin(longitudeDifference / 2) ** 2;

  return (
    EARTH_RADIUS_METERS *
    2 *
    Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine))
  );
}

function formatInstruction(type: string, modifier: string, roadName: string) {
  if (type === "depart") {
    return roadName ? `Start on ${roadName}` : "Start";
  }
  if (type === "arrive") return "Arrive at destination";

  const action = type.replace(/_/g, " ");
  const direction = modifier ? ` ${modifier}` : "";
  const road = roadName ? ` onto ${roadName}` : "";

  if (type === "turn") return `Turn${direction}${road}`;
  if (type === "roundabout" || type === "rotary") {
    return `Enter the ${action}${road}`;
  }

  return `${action.charAt(0).toUpperCase()}${action.slice(
    1,
  )}${direction}${road}`;
}

function parseDrivingRoute(value: unknown): DrivingRoute {
  const response = isRecord(value) ? value : null;
  if (!response) {
    throw new Error("The routing service returned an invalid response.");
  }
  if (response.code !== "Ok") {
    throw new Error(
      typeof response.message === "string"
        ? response.message
        : "No drivable route was found for those coordinates.",
    );
  }

  const routes = response.routes;
  const firstRoute =
    Array.isArray(routes) && routes.length > 0 && isRecord(routes[0])
      ? routes[0]
      : null;
  const geometry =
    firstRoute && isRecord(firstRoute.geometry) ? firstRoute.geometry : null;
  const rawCoordinates = geometry?.coordinates;

  if (
    !firstRoute ||
    typeof firstRoute.distance !== "number" ||
    typeof firstRoute.duration !== "number" ||
    !Array.isArray(rawCoordinates) ||
    rawCoordinates.length < 2
  ) {
    throw new Error("The routing service returned an incomplete route.");
  }

  const coordinates: MapCoordinate[] = rawCoordinates.map((coordinate) => {
    const parsedCoordinate = parseCoordinate(coordinate);
    if (!parsedCoordinate) {
      throw new Error("The routing service returned invalid route geometry.");
    }
    return parsedCoordinate;
  });

  const waypoints = response.waypoints;
  const start =
    Array.isArray(waypoints) && isRecord(waypoints[0])
      ? parseCoordinate(waypoints[0].location)
      : null;
  const end =
    Array.isArray(waypoints) && isRecord(waypoints[1])
      ? parseCoordinate(waypoints[1].location)
      : null;
  const legs = Array.isArray(firstRoute.legs) ? firstRoute.legs : [];
  const steps: RouteStep[] = [];

  for (const legValue of legs) {
    if (!isRecord(legValue) || !Array.isArray(legValue.steps)) continue;
    for (const stepValue of legValue.steps) {
      if (!isRecord(stepValue) || typeof stepValue.distance !== "number") {
        continue;
      }

      const maneuver = isRecord(stepValue.maneuver) ? stepValue.maneuver : {};
      const type =
        typeof maneuver.type === "string" ? maneuver.type : "continue";
      const modifier =
        typeof maneuver.modifier === "string" ? maneuver.modifier : "";
      const name = typeof stepValue.name === "string" ? stepValue.name : "";

      steps.push({
        instruction: formatInstruction(type, modifier, name),
        distance: stepValue.distance,
      });
    }
  }

  const cumulativeDistances = [0];
  for (let index = 1; index < coordinates.length; index += 1) {
    cumulativeDistances.push(
      cumulativeDistances[index - 1] +
        distanceBetween(coordinates[index - 1], coordinates[index]),
    );
  }

  return {
    coordinates,
    start: start ?? coordinates[0],
    end: end ?? coordinates[coordinates.length - 1],
    distance: firstRoute.distance,
    duration: firstRoute.duration,
    steps,
    cumulativeDistances,
    totalDistance: cumulativeDistances[cumulativeDistances.length - 1],
  };
}

function getBearing(from: MapCoordinate, to: MapCoordinate) {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const firstLatitude = toRadians(from[1]);
  const secondLatitude = toRadians(to[1]);
  const longitudeDifference = toRadians(to[0] - from[0]);
  const y = Math.sin(longitudeDifference) * Math.cos(secondLatitude);
  const x =
    Math.cos(firstLatitude) * Math.sin(secondLatitude) -
    Math.sin(firstLatitude) *
      Math.cos(secondLatitude) *
      Math.cos(longitudeDifference);

  return (Math.atan2(y, x) * 180) / Math.PI;
}

function getCoordinateAtDistance(
  route: DrivingRoute,
  distance: number,
): MapCoordinate {
  const { coordinates, cumulativeDistances, totalDistance } = route;
  const targetDistance = Math.min(Math.max(distance, 0), totalDistance);
  let low = 1;
  let high = cumulativeDistances.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (cumulativeDistances[middle] < targetDistance) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  const segmentStart = coordinates[low - 1];
  const segmentEnd = coordinates[low];
  const segmentDistance =
    cumulativeDistances[low] - cumulativeDistances[low - 1];
  if (segmentDistance <= 0) return segmentEnd;

  const segmentProgress =
    (targetDistance - cumulativeDistances[low - 1]) / segmentDistance;

  return [
    segmentStart[0] + (segmentEnd[0] - segmentStart[0]) * segmentProgress,
    segmentStart[1] + (segmentEnd[1] - segmentStart[1]) * segmentProgress,
  ];
}

function getTruckPosition(
  route: DrivingRoute,
  progress: number,
): MovingTruckPosition {
  const targetDistance = route.totalDistance * progress;
  const position = getCoordinateAtDistance(route, targetDistance);
  const headingStart = getCoordinateAtDistance(
    route,
    Math.max(0, targetDistance - 8),
  );
  const headingEnd = getCoordinateAtDistance(
    route,
    Math.min(route.totalDistance, targetDistance + 8),
  );

  return {
    longitude: position[0],
    latitude: position[1],
    bearing: getBearing(headingStart, headingEnd),
  };
}

function parseCoordinateInput(value: string) {
  if (!value.trim()) return null;
  const coordinate = Number(value);
  return Number.isFinite(coordinate) ? coordinate : null;
}

function formatDistance(meters: number) {
  return meters >= 1000
    ? `${(meters / 1000).toFixed(1)} km`
    : `${Math.round(meters)} m`;
}

function formatDuration(seconds: number) {
  const totalMinutes = Math.round(seconds / 60);
  if (totalMinutes < 60) return `${totalMinutes} min`;

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes === 0 ? `${hours} hr` : `${hours} hr ${minutes} min`;
}

function CoordinateInput({
  id,
  label,
  value,
  min,
  max,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  min: string;
  max: string;
  onChange: Dispatch<SetStateAction<string>>;
}) {
  return (
    <label className="block text-xs font-medium text-foreground" htmlFor={id}>
      {label}
      <input
        id={id}
        type="number"
        inputMode="decimal"
        step="any"
        min={min}
        max={max}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Decimal degrees"
        required
        className="mt-1 block w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-accent focus:outline-none"
      />
    </label>
  );
}

export default function DrivingRouteDemo() {
  const [startLatitude, setStartLatitude] = useState("");
  const [startLongitude, setStartLongitude] = useState("");
  const [endLatitude, setEndLatitude] = useState("");
  const [endLongitude, setEndLongitude] = useState("");
  const [route, setRoute] = useState<DrivingRoute | null>(null);
  const [truckPosition, setTruckPosition] =
    useState<MovingTruckPosition | null>(null);
  const [followTruck, setFollowTruck] = useState(false);
  const [speedMultiplier, setSpeedMultiplier] = useState(0.25);
  const [progress, setProgress] = useState(0);
  const [playbackState, setPlaybackState] = useState<PlaybackState>("idle");
  const [playbackKey, setPlaybackKey] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const progressRef = useRef(0);
  const mapRef = useRef<InteractiveCoordinateMapHandle>(null);

  const handleTruckError = useCallback((error: Error) => {
    setErrorMessage(`Truck model failed to load: ${error.message}`);
  }, []);

  const routeOverlay = useMemo<DrivingRouteOverlay | null>(
    () =>
      route
        ? {
            coordinates: route.coordinates,
            start: route.start,
            end: route.end,
          }
        : null,
    [route],
  );

  useEffect(() => {
    if (!route || playbackState !== "playing") return;

    const baseDuration = Math.min(
      60_000,
      Math.max(15_000, (route.totalDistance / 1000) * 1200),
    );
    const duration = baseDuration / speedMultiplier;
    const startedAt = performance.now() - progressRef.current * duration;
    let frameId = 0;

    const animate = (now: number) => {
      const nextProgress = Math.min((now - startedAt) / duration, 1);
      progressRef.current = nextProgress;
      setProgress(nextProgress);
      setTruckPosition(getTruckPosition(route, nextProgress));

      if (nextProgress === 1) {
        setPlaybackState("complete");
        return;
      }

      frameId = requestAnimationFrame(animate);
    };

    frameId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frameId);
  }, [playbackKey, playbackState, route, speedMultiplier]);

  const startDrive = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    const fromLatitude = parseCoordinateInput(startLatitude);
    const fromLongitude = parseCoordinateInput(startLongitude);
    const toLatitude = parseCoordinateInput(endLatitude);
    const toLongitude = parseCoordinateInput(endLongitude);

    if (
      fromLatitude === null ||
      fromLongitude === null ||
      toLatitude === null ||
      toLongitude === null
    ) {
      setErrorMessage("Enter all four coordinates as decimal degrees.");
      return;
    }
    if (
      fromLatitude < -90 ||
      fromLatitude > 90 ||
      toLatitude < -90 ||
      toLatitude > 90 ||
      fromLongitude < -180 ||
      fromLongitude > 180 ||
      toLongitude < -180 ||
      toLongitude > 180
    ) {
      setErrorMessage(
        "Latitude must be between -90 and 90; longitude between -180 and 180.",
      );
      return;
    }
    if (fromLatitude === toLatitude && fromLongitude === toLongitude) {
      setErrorMessage("Choose different start and destination coordinates.");
      return;
    }

    setIsLoading(true);
    setRoute(null);
    setTruckPosition(null);
    setPlaybackState("idle");
    setProgress(0);
    progressRef.current = 0;

    const url = new URL(
      `${ROUTING_URL}/${fromLongitude},${fromLatitude};${toLongitude},${toLatitude}`,
    );
    url.searchParams.set("overview", "full");
    url.searchParams.set("geometries", "geojson");
    url.searchParams.set("steps", "true");

    try {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(
          `The routing service returned an error (${response.status}). Try again later.`,
        );
      }

      const result = parseDrivingRoute(await response.json());
      setRoute(result);
      setTruckPosition(getTruckPosition(result, 0));
      setPlaybackState("playing");
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Unable to calculate this route. Try again later.",
      );
    } finally {
      setIsLoading(false);
    }
  };

  const replay = () => {
    if (!route) return;
    progressRef.current = 0;
    setProgress(0);
    setTruckPosition(getTruckPosition(route, 0));
    setPlaybackState("playing");
    setPlaybackKey((current) => current + 1);
  };

  return (
    <div className="space-y-4">
      <form
        onSubmit={startDrive}
        className="rounded-xl border border-border bg-background p-4 shadow-sm"
      >
        <h2 className="text-sm font-semibold text-foreground">
          Enter route coordinates
        </h2>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <CoordinateInput
            id="route-start-latitude"
            label="Start latitude"
            value={startLatitude}
            min="-90"
            max="90"
            onChange={setStartLatitude}
          />
          <CoordinateInput
            id="route-start-longitude"
            label="Start longitude"
            value={startLongitude}
            min="-180"
            max="180"
            onChange={setStartLongitude}
          />
          <CoordinateInput
            id="route-end-latitude"
            label="Destination latitude"
            value={endLatitude}
            min="-90"
            max="90"
            onChange={setEndLatitude}
          />
          <CoordinateInput
            id="route-end-longitude"
            label="Destination longitude"
            value={endLongitude}
            min="-180"
            max="180"
            onChange={setEndLongitude}
          />
        </div>
        <div className="mt-4">
          <p className="text-xs font-medium text-foreground">
            Quick routes (click to fill the fields)
          </p>
          <div
            aria-label="Preset routes"
            className="mt-2 flex flex-wrap gap-2"
            role="group"
          >
            {PRESET_ROUTES.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setStartLatitude(preset.startLatitude);
                  setStartLongitude(preset.startLongitude);
                  setEndLatitude(preset.endLatitude);
                  setEndLongitude(preset.endLongitude);
                  setErrorMessage(null);
                }}
                className="rounded-md border border-border px-3 py-1.5 text-xs text-foreground transition-colors hover:bg-muted"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={isLoading}
            className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground transition-opacity hover:opacity-80 disabled:cursor-wait disabled:opacity-60"
          >
            {isLoading ? "Finding route..." : "Start drive"}
          </button>
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={followTruck}
              onChange={(event) => setFollowTruck(event.target.checked)}
              className="h-4 w-4 rounded border-border accent-accent"
            />
            Follow truck with camera
          </label>
          <p className="text-xs text-muted-foreground">
            Coordinates are sent to{" "}
            <a
              href="https://project-osrm.org/"
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-2"
            >
              OSRM
            </a>{" "}
            to calculate the route. No live traffic is used.
          </p>
        </div>
        {errorMessage && (
          <p className="mt-3 text-sm text-destructive" role="alert">
            {errorMessage}
          </p>
        )}
      </form>

      {route && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-background p-3 shadow-sm">
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <span className="font-medium text-foreground">
              {formatDistance(route.distance)}
            </span>
            <span className="text-muted-foreground">
              Estimated drive: {formatDuration(route.duration)} (no live
              traffic)
            </span>
            <span className="text-muted-foreground">
              Simulation: {Math.round(progress * 100)}%
            </span>
          </div>
          <div className="flex gap-2">
            {playbackState === "playing" ? (
              <button
                type="button"
                onClick={() => setPlaybackState("paused")}
                className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
              >
                Pause
              </button>
            ) : playbackState === "paused" ? (
              <button
                type="button"
                onClick={() => setPlaybackState("playing")}
                className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
              >
                Resume
              </button>
            ) : null}
            <button
              type="button"
              onClick={replay}
              className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
            >
              Replay
            </button>
          </div>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Speed
            <select
              value={speedMultiplier}
              onChange={(event) =>
                setSpeedMultiplier(Number(event.target.value))
              }
              className="rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground"
            >
              <option value={0.25}>0.25x - Slow</option>
              <option value={0.5}>0.5x</option>
              <option value={1}>1x</option>
            </select>
          </label>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Click the 3D building near Binh Chanh to view the sample 200 m² house
          listing. The same map displays your route and truck simulation.
        </p>
        <button
          type="button"
          onClick={() => mapRef.current?.focusItem("binh-chanh-garden-house")}
          className="rounded-md border border-border px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted"
        >
          Focus house
        </button>
      </div>
      <div className="h-[65vh] min-h-[500px]">
        <InteractiveCoordinateMap
          ref={mapRef}
          items={houseListings}
          initialCenter={{ lat: 10.6965, lng: 106.5762, zoom: 15 }}
          route={routeOverlay}
          truckPosition={truckPosition}
          followTruck={followTruck}
          onTruckError={handleTruckError}
          height="100%"
        />
      </div>

      {route && (
        <section
          aria-labelledby="driving-directions-heading"
          className="rounded-xl border border-border bg-background p-4 shadow-sm"
        >
          <h2
            id="driving-directions-heading"
            className="text-sm font-semibold text-foreground"
          >
            Driving directions
          </h2>
          {route.steps.length > 0 ? (
            <ol className="mt-3 grid gap-2 sm:grid-cols-2">
              {route.steps.map((step, index) => (
                <li
                  key={`${index}-${step.instruction}`}
                  className="flex items-start justify-between gap-3 rounded-md bg-muted/60 px-3 py-2 text-sm"
                >
                  <span className="text-foreground">
                    <span className="mr-2 text-xs text-muted-foreground">
                      {index + 1}.
                    </span>
                    {step.instruction}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatDistance(step.distance)}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">
              No step-by-step directions were returned for this route.
            </p>
          )}
        </section>
      )}

      <p className="text-xs text-muted-foreground">
        Truck model:{" "}
        <a
          href="https://sketchfab.com/3d-models/low-poly-truck-98826ebd44e2492298ac925461509216"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2"
        >
          &quot;Low Poly Truck&quot; by Arifido._
        </a>{" "}
        licensed under{" "}
        <a
          href="https://creativecommons.org/licenses/by/4.0/"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2"
        >
          CC BY 4.0
        </a>
        .
      </p>
    </div>
  );
}
