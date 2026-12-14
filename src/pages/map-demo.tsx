import dynamic from "next/dynamic";
import { NextSeo } from "next-seo";

import { siteMetadata } from "@/data/siteMetaData.mjs";

const DrivingRouteDemo = dynamic(
  () =>
    import("@/components/map/driving-route-demo").then(
      (module) => module.default,
    ),
  {
    ssr: false,
  },
);

export default function MapDemoPage() {
  return (
    <>
      <NextSeo
        title="Interactive Map Demo | Quy Dinh Tran"
        description="Explore a sample property plotted from custom coordinates and try a simulated driving route on a 3D map."
        canonical={`${siteMetadata.siteUrl}/map-demo`}
      />
      <section className="mx-auto mb-40 mt-6 w-full px-6 sm:mt-12 sm:px-14 md:px-20">
        <div className="mx-auto max-w-7xl">
          <h1 className="text-2xl font-semibold text-foreground md:text-4xl">
            3D Map Demo
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Explore custom coordinate data, click the sample house to view its
            details, or enter start and destination coordinates to simulate a
            drive. Drag to pan, scroll to zoom, and right-drag to tilt or
            rotate.
          </p>
          <div className="mt-8">
            <DrivingRouteDemo />
          </div>
        </div>
      </section>
    </>
  );
}
