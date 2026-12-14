import type { MapCoordinateItem } from "@/components/map/interactive-coordinate-map";

export const houseListings: MapCoordinateItem[] = [
  {
    id: "binh-chanh-garden-house",
    title: "Outskirts Garden House",
    lat: 10.6965,
    lng: 106.5762,
    value: 0,
    category: "active",
    landAreaSqm: 200,
    landBoundary: [
      [106.576154, 10.69641],
      [106.576246, 10.69641],
      [106.576246, 10.69659],
      [106.576154, 10.69659],
    ],
    footprint: [
      [106.576163, 10.696455],
      [106.576237, 10.696455],
      [106.576237, 10.696545],
      [106.576163, 10.696545],
    ],
    buildingHeight: 8,
    notes:
      "Sample property listing in Binh Chanh, on the outskirts of Ho Chi Minh City.",
    metadata: {
      "Building footprint": "80 m²",
      Bedrooms: 3,
      Bathrooms: 2,
      Price: "₫3.2 billion",
      Location: "Binh Chanh, Ho Chi Minh City",
    },
  },
];
