export function getOccupancyStatus(occupancy: number, capacity: number) {
  if (occupancy > capacity) return { label: "Over capacity", color: "error" } as const;
  if (occupancy === capacity) return { label: "At capacity", color: "error" } as const;
  if (occupancy >= capacity * 0.8) return { label: "Busy", color: "warning" } as const;
  if (occupancy >= capacity * 0.5) return { label: "Moderate", color: "info" } as const;
  return { label: "Quiet", color: "success" } as const;
}
