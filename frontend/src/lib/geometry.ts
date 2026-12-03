export interface Point {
  x: number
  y: number
}

export function sub(a: Point, b: Point): Point {
  return { x: a.x - b.x, y: a.y - b.y }
}

export function add(a: Point, b: Point): Point {
  return { x: a.x + b.x, y: a.y + b.y }
}

export function scale(a: Point, k: number): Point {
  return { x: a.x * k, y: a.y * k }
}

export function mid(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

export function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function norm(a: Point): Point {
  const len = Math.hypot(a.x, a.y) || 1
  return { x: a.x / len, y: a.y / len }
}

export function smoothPoint(prev: Point | null, next: Point, alpha: number): Point {
  if (!prev) return next
  return {
    x: prev.x + (next.x - prev.x) * alpha,
    y: prev.y + (next.y - prev.y) * alpha,
  }
}
