/**
 * Guarded call into Package 1's PlacementSystem.requestPriorityPlacement (plan section 8). Until that method exists
 * (P1 not merged), this does nothing and returns false, so the defence package builds and runs on its own.
 */
import PlacementSystem from "@core/mod/combat/core/PlacementSystem";

type PriorityKind = "wall" | "spike" | "trap";
type RequestFn = (kind: PriorityKind, angle: number | null, reason: string) => boolean;

export function requestPriorityPlacement(kind: PriorityKind, angle: number | null, reason: string): boolean {
    const request = (PlacementSystem as unknown as { requestPriorityPlacement?: RequestFn }).requestPriorityPlacement;
    if (typeof request !== "function") return false;
    return request.call(PlacementSystem, kind, angle, reason) === true;
}
