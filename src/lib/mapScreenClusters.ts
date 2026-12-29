import type { MapPoint } from './toiletGrouping'

type ScreenPoint = { x: number; y: number }
type Cell = {
  column: number
  row: number
  count: number
  sumX: number
  sumY: number
  sumLatitude: number
  sumLongitude: number
  single?: MapPoint
}

function gridSize(level: number, mobile: boolean) {
  if (level === 5) return mobile ? 92 : 104
  if (level === 6) return mobile ? 124 : 168
  if (level === 7) return mobile ? 152 : 200
  return mobile ? 164 : 224
}

export function clusterScreenPoints(
  points: MapPoint[],
  level: number,
  mobile: boolean,
  project: (point: MapPoint) => ScreenPoint,
): MapPoint[] {
  if (level < 5 || points.length < 2) return points

  const size = gridSize(level, mobile)
  const cells = new Map<string, Cell>()
  for (const point of points) {
    const { x, y } = project(point)
    const column = Math.floor(x / size)
    const row = Math.floor(y / size)
    const key = `${column}:${row}`
    let cell = cells.get(key)
    if (!cell) {
      cell = { column, row, count: 0, sumX: 0, sumY: 0, sumLatitude: 0, sumLongitude: 0, single: point }
      cells.set(key, cell)
    } else {
      cell.single = undefined
    }
    cell.count += point.count
    cell.sumX += x * point.count
    cell.sumY += y * point.count
    cell.sumLatitude += point.latitude * point.count
    cell.sumLongitude += point.longitude * point.count
  }

  const result: MapPoint[] = []
  const ordered = [...cells.values()].sort((a, b) => a.row - b.row || a.column - b.column)
  const radiusSquared = (size * 0.55) ** 2
  for (const cell of ordered) {
    if (!cells.delete(`${cell.column}:${cell.row}`)) continue
    // Use the original center for all eight neighbors so a chain cannot absorb a whole city.
    const x = cell.sumX / cell.count
    const y = cell.sumY / cell.count
    for (let row = cell.row - 1; row <= cell.row + 1; row++) {
      for (let column = cell.column - 1; column <= cell.column + 1; column++) {
        const key = `${column}:${row}`
        const neighbor = cells.get(key)
        if (!neighbor) continue
        const dx = neighbor.sumX / neighbor.count - x
        const dy = neighbor.sumY / neighbor.count - y
        if (dx * dx + dy * dy > radiusSquared) continue
        cells.delete(key)
        cell.single = undefined
        cell.count += neighbor.count
        cell.sumLatitude += neighbor.sumLatitude
        cell.sumLongitude += neighbor.sumLongitude
      }
    }
    // A single source point retains its ID or co-located toilets and click action.
    result.push(cell.single ?? {
      count: cell.count,
      latitude: Number((cell.sumLatitude / cell.count).toFixed(9)),
      longitude: Number((cell.sumLongitude / cell.count).toFixed(9)),
    })
  }
  return result
}
