import type { MapCoordinateItem } from "@/components/map/interactive-coordinate-map";

export const houseListings: MapCoordinateItem[] = [
  {
    id: "binh-chanh-garden-house",
    title: "Outskirts Garden House",
    lat: 10.8072,
    lng: 106.8594,
    value: 0,
    category: "active",
    landAreaSqm: 200,
    landBoundary: [
      [106.859354, 10.80711],
      [106.859446, 10.80711],
      [106.859446, 10.80729],
      [106.859354, 10.80729],
    ],
    footprint: [
      [106.859363, 10.807155],
      [106.859437, 10.807155],
      [106.859437, 10.807245],
      [106.859363, 10.807245],
    ],
    buildingHeight: 8,
    notes: "Sample property listing in Ho Chi Minh City.",
    metadata: {
      "Building footprint": "80 m²",
      Bedrooms: 3,
      Bathrooms: 2,
      Price: "₫3.2 billion",
      Location: "Ho Chi Minh City",
    },
  },
];
