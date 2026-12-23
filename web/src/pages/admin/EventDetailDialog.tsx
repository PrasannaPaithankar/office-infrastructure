import { useCallback, useEffect, useState } from "react"
import { BellRing, Send } from "lucide-react"
import { toast } from "sonner"
import { StatusBadge } from "@/components/StatusBadge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { api, detailText, fmtDate, type EventDetail } from "@/lib/api"

type Props = { eventId: number | null; onClose: () => void; onChanged: () => void }

export default function EventDetailDialog({ eventId, onClose, onChanged }: Props) {
  const [event, setEvent] = useState<EventDetail | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    if (eventId) api.get<EventDetail>(`/admin/events/${eventId}`).then(setEvent).catch((e) => toast.error(e.message))
    else setEvent(null)
  }, [eventId])

  useEffect(load, [load])

  const run = async (action: "dispatch" | "close", label: string) => {
    setBusy(true)
    try {
      await api.post(`/admin/events/${eventId}/${action}`)
      toast.success(label)
    } catch (e) {
      toast.error((e as Error).message)
    }
    setBusy(false)
    load()
    onChanged()
  }

  const stats = event && [
    { label: `Clients · ${event.operators} operator(s)`, value: event.total },
    { label: "Open", value: event.open },
    { label: "Completed", value: event.completed },
    { label: "Incomplete", value: event.incomplete },
  ]

  return (
    <Dialog open={!!eventId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {event?.name ?? "Loading…"} {event && <StatusBadge status={event.status} />}
          </DialogTitle>
          <DialogDescription>
            {event?.request_name && `${event.request_name} · `}
            {event && `${fmtDate(event.start_at)} → ${fmtDate(event.end_at)}`}
            {event?.description && ` · ${event.description}`}
          </DialogDescription>
        </DialogHeader>

        {event?.status === "scheduled" && (
          <p className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-800">
            Preview from the current client list. The final list is built when the task starts.
          </p>
        )}

        {event && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {stats!.map((s) => (
                <div key={s.label} className="rounded-lg border bg-muted/30 p-3">
                  <p className="text-xs text-muted-foreground">{s.label}</p>
                  <p className="text-xl font-semibold">{s.value}</p>
                </div>
              ))}
            </div>

            {event.status !== "closed" && event.total > 0 && (
              <div className="flex flex-wrap gap-2">
                {event.status === "scheduled" && (
                  <Button size="sm" disabled={busy} onClick={() => run("dispatch", "Tasks released to operators")}>
                    <Send /> Start now
                  </Button>
                )}
                {event.status === "active" && (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => run("close", "Task closed and reminders sent")}>
                    <BellRing /> End now & send reminders
                  </Button>
                )}
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-auto rounded-lg border">
              <Table>
                <TableHeader className="sticky top-0 bg-background">
                  <TableRow>
                    <TableHead>Client</TableHead>
                    <TableHead>Operator</TableHead>
                    <TableHead>Details</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {event.tasks.map((t) => (
                    <TableRow key={t.id}>
                      <TableCell className="font-medium">{t.client_name}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{t.operator_name}</TableCell>
                      <TableCell className="max-w-72 text-xs text-muted-foreground">
                        <span className="line-clamp-2 whitespace-normal">{detailText(t.details).join(" · ") || "—"}</span>
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={t.status} />
                        {t.completed_at && <p className="mt-1 text-xs text-muted-foreground">{fmtDate(t.completed_at)}</p>}
                      </TableCell>
                    </TableRow>
                  ))}
                  {event.tasks.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={4} className="py-8 text-center text-muted-foreground">No clients have this request.</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
