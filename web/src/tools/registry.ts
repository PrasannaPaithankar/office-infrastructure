import type { ComponentType } from "react"
import type { LucideIcon } from "lucide-react"

/**
 * Tools registry. Each entry becomes a card on the Tools tab and a route at
 * /tools/:id. See docs/TOOLS_PLAN.md for how to add a tool.
 */
export type ToolDefinition = {
  id: string
  name: string
  description: string
  icon: LucideIcon
  component: ComponentType
  status?: "beta" | "stable"
}

export const tools: ToolDefinition[] = []
