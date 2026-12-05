import dynamic from "next/dynamic";
import { NextSeo } from "next-seo";

import { siteMetadata } from "@/data/siteMetaData.mjs";

const InteractiveCoordinateMap = dynamic(
  () =>
    import("@/components/map/interactive-coordinate-map").then(
      (module) => module.default,
    ),
  {
    ssr: false,
  },
);

export default function ThreeDMapPage() {
  return (
    <>
      <NextSeo
        title="3D Coordinate Map | Quy Dinh Tran"
        description="Explore OpenStreetMap building footprints in central Ho Chi Minh City."
        canonical={`${siteMetadata.siteUrl}/map-3d`}
      />
      <section className="mx-auto mb-40 mt-6 w-full px-6 sm:mt-12 sm:px-14 md:px-20">
        <div className="mx-auto max-w-7xl">
          <h1 className="text-2xl font-semibold text-foreground md:text-4xl">
            3D Map
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Drag to pan, scroll to zoom, and right-drag to tilt or rotate.
          </p>
          <p className="mt-2 text-sm text-muted-foreground">
            Pan, zoom, tilt, or rotate. Building tiles load for the visible area
            as you navigate.
          </p>
          <div className="mt-8 h-[70vh] min-h-[500px]">
            <InteractiveCoordinateMap
              items={[]}
              initialCenter={{ lat: 10.775, lng: 106.701, zoom: 15 }}
              height="100%"
            />
          </div>
        </div>
      </section>
    </>
  );
}
