import { BellRing, Info, TriangleAlert, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { fmtDate, type Notification } from "@/lib/api"

const look = {
  assigned: { icon: Info, cls: "border-blue-200 bg-blue-50 text-blue-900" },
  reminder: { icon: BellRing, cls: "border-amber-200 bg-amber-50 text-amber-900" },
  report: { icon: TriangleAlert, cls: "border-amber-200 bg-amber-50 text-amber-900" },
}

export default function NotificationList({ items, onDismiss }: { items: Notification[]; onDismiss: (id: number) => void }) {
  if (!items.length) return null
  return (
    <div className="space-y-2">
      {items.map((n) => {
        const { icon: Icon, cls } = look[n.kind] ?? look.assigned
        return (
          <div key={n.id} className={cn("flex items-start gap-3 rounded-xl border p-3", cls)}>
            <Icon className="mt-0.5 size-4 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{n.title}</p>
              {n.body && <p className="mt-0.5 text-xs whitespace-pre-line opacity-80">{n.body}</p>}
              <p className="mt-1 text-xs opacity-60">{fmtDate(n.created_at)}</p>
            </div>
            <Button variant="ghost" size="icon" className="size-7 hover:bg-black/5" title="Dismiss" onClick={() => onDismiss(n.id)}>
              <X />
            </Button>
          </div>
        )
      })}
    </div>
  )
}
