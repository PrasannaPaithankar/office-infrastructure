import { useCallback, useEffect, useState } from "react"
import { CalendarPlus, Eye, Pencil, Repeat2, Trash2 } from "lucide-react"
import { toast } from "sonner"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { api, fmtDate, REPEAT_LABELS, type EventSummary } from "@/lib/api"
import EventDetailDialog from "./EventDetailDialog"
import EventFormDialog from "./EventFormDialog"
import { StatusBadge } from "@/components/StatusBadge"

export default function EventsPanel({ onChanged }: { onChanged?: () => void }) {
  const [events, setEvents] = useState<EventSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<EventSummary | null>(null)
  const [viewing, setViewing] = useState<number | null>(null)
  const [deleting, setDeleting] = useState<EventSummary | null>(null)

  const load = useCallback(() => {
    api.get<EventSummary[]>("/admin/events").then(setEvents).catch((e) => toast.error(e.message)).finally(() => setLoading(false))
    onChanged?.()
  }, [onChanged])

  useEffect(() => {
    load()
    const t = setInterval(load, 30000)
    return () => clearInterval(t)
  }, [load])

  const openForm = (e: EventSummary | null) => {
    setEditing(e)
    setFormOpen(true)
  }

  const remove = async () => {
    if (!deleting) return
    try {
      await api.del(`/admin/events/${deleting.id}`)
      toast.success("Task deleted")
      load()
    } catch (e) {
      toast.error((e as Error).message)
    }
    setDeleting(null)
  }

  return (
    <Card className="gap-0 py-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
        <div>
          <h2 className="font-semibold">Tasks</h2>
          <p className="text-sm text-muted-foreground">Each task sends a task list to the operators of every client with that request.</p>
        </div>
        <Button onClick={() => openForm(null)}>
          <CalendarPlus /> New task
        </Button>
      </div>

      {!loading && events.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-16 text-center">
          <CalendarPlus className="size-8 text-muted-foreground" />
          <p className="font-medium">No tasks yet</p>
          <p className="text-sm text-muted-foreground">Add clients and their requests first, then schedule a task for a request.</p>
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Task</TableHead>
              <TableHead className="hidden sm:table-cell">Schedule</TableHead>
              <TableHead className="hidden md:table-cell">Clients</TableHead>
              <TableHead className="hidden sm:table-cell">Progress</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="pr-4 text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {events.map((e) => {
              const pct = e.total ? Math.round((e.completed / e.total) * 100) : 0
              return (
                <TableRow key={e.id}>
                  <TableCell className="min-w-32 max-w-64 pl-4 whitespace-normal">
                    <button className="truncate text-left font-medium hover:underline" onClick={() => setViewing(e.id)}>
                      {e.name}
                    </button>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {e.request_name && <Badge variant="secondary">{e.request_name}</Badge>}
                      {e.repeat !== "none" && (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <Repeat2 className="size-3" /> {REPEAT_LABELS[e.repeat]}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground sm:hidden">
                      {fmtDate(e.start_at)} → {fmtDate(e.end_at)} · {e.completed}/{e.total} done
                    </p>
                  </TableCell>
                  <TableCell className="hidden text-sm sm:table-cell">
                    <div>{fmtDate(e.start_at)}</div>
                    <div className="text-xs text-muted-foreground">→ {fmtDate(e.end_at)}</div>
                  </TableCell>
                  <TableCell className="hidden text-sm md:table-cell">
                    {e.total}
                    <span className="text-xs text-muted-foreground"> · {e.operators} operator{e.operators === 1 ? "" : "s"}</span>
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="text-xs text-muted-foreground">{e.completed}/{e.total}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={e.status} />
                    {e.incomplete > 0 && <span className="ml-1.5 text-xs text-amber-700">{e.incomplete} incomplete</span>}
                  </TableCell>
                  <TableCell className="pr-4 text-right">
                    <Button variant="ghost" size="icon" title="View" className="hidden sm:inline-flex" onClick={() => setViewing(e.id)}><Eye /></Button>
                    <Button variant="ghost" size="icon" title="Edit" disabled={e.status === "closed"} onClick={() => openForm(e)}><Pencil /></Button>
                    <Button variant="ghost" size="icon" title="Delete" className="text-destructive hover:text-destructive" onClick={() => setDeleting(e)}>
                      <Trash2 />
                    </Button>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      )}

      <EventFormDialog open={formOpen} event={editing} onOpenChange={setFormOpen} onSaved={load} />
      <EventDetailDialog eventId={viewing} onClose={() => setViewing(null)} onChanged={load} />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{deleting?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes this occurrence and its items, including from operators' task lists.
              {deleting?.repeat !== "none" && deleting?.status === "scheduled" && " Deleting the upcoming occurrence also stops the series."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={remove}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
