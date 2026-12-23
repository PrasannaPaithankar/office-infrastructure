import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import type { EventStatus, TaskStatus } from "@/lib/api"

const styles: Record<EventStatus | TaskStatus, string> = {
  scheduled: "bg-slate-100 text-slate-700",
  active: "bg-blue-100 text-blue-700",
  closed: "bg-zinc-200 text-zinc-700",
  pending: "bg-slate-100 text-slate-700",
  open: "bg-blue-100 text-blue-700",
  completed: "bg-emerald-100 text-emerald-700",
  incomplete: "bg-amber-100 text-amber-800",
}

export function StatusBadge({ status, className }: { status: EventStatus | TaskStatus; className?: string }) {
  return <Badge className={cn("capitalize", styles[status], className)}>{status}</Badge>
}
