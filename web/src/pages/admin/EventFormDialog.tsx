import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { api, REPEAT_LABELS, toLocalInput, type EventSummary, type Repeat, type RequestType } from "@/lib/api"

type Props = {
  open: boolean
  event: EventSummary | null
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}

const EMPTY = { request_id: "", name: "", description: "", start_at: "", end_at: "", repeat: "none" as Repeat }
const repeatItems = Object.entries(REPEAT_LABELS).map(([value, label]) => ({ value, label }))

export default function EventFormDialog({ open, event, onOpenChange, onSaved }: Props) {
  const [form, setForm] = useState(EMPTY)
  const [requests, setRequests] = useState<RequestType[]>([])
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  const started = !!event && event.status !== "scheduled"

  useEffect(() => {
    if (!open) return
    api.get<RequestType[]>("/admin/requests").then(setRequests).catch(() => {})
    setForm(
      event
        ? {
            request_id: event.request_id ? String(event.request_id) : "",
            name: event.name,
            description: event.description,
            start_at: toLocalInput(event.start_at),
            end_at: toLocalInput(event.end_at),
            repeat: event.repeat,
          }
        : EMPTY,
    )
    setError("")
  }, [open, event])

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }))

  const pickRequest = (id: string | null) => {
    if (!id) return
    const prevName = requests.find((r) => String(r.id) === form.request_id)?.name
    const next = requests.find((r) => String(r.id) === id)
    // Keep a custom name; otherwise follow the selected request.
    setForm((f) => ({ ...f, request_id: id, name: !f.name || f.name === prevName ? (next?.name ?? f.name) : f.name }))
  }

  const selected = requests.find((r) => String(r.id) === form.request_id)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.request_id) return setError("Please choose a request.")
    setSaving(true)
    setError("")
    try {
      const body = {
        ...form,
        request_id: Number(form.request_id),
        start_at: new Date(form.start_at).toISOString(),
        end_at: new Date(form.end_at).toISOString(),
      }
      if (event) await api.put(`/admin/events/${event.id}`, body)
      else await api.post("/admin/events", body)
      toast.success("Task saved")
      onSaved()
      onOpenChange(false)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{event ? "Edit task" : "New task"}</DialogTitle>
          <DialogDescription>
            At the start time every client with this request is added to their operator's task list. Open items trigger reminders at the end time.
          </DialogDescription>
        </DialogHeader>
        <form id="event-form" onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label>Request</Label>
            <Select
              value={form.request_id || null}
              onValueChange={(v) => pickRequest(v as string | null)}
              items={requests.map((r) => ({ value: String(r.id), label: r.name }))}
              disabled={started}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder={requests.length ? "Choose a request" : "No requests yet — add them in Clients"} />
              </SelectTrigger>
              <SelectContent>
                {requests.map((r) => (
                  <SelectItem key={r.id} value={String(r.id)}>
                    {r.name}
                    <span className="ml-auto pl-3 text-xs text-muted-foreground">{r.clients} client{r.clients === 1 ? "" : "s"}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selected && (
              <p className="text-xs text-muted-foreground">
                {selected.clients} active client{selected.clients === 1 ? "" : "s"} currently need {selected.name}.
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="ev-name">Task list name</Label>
            <Input id="ev-name" required value={form.name} onChange={set("name")} placeholder="Tax 1 filing" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ev-desc">Description</Label>
            <Textarea id="ev-desc" rows={2} value={form.description} onChange={set("description")} placeholder="Optional" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="ev-start">Start</Label>
              <Input id="ev-start" type="datetime-local" required value={form.start_at} onChange={set("start_at")} disabled={started} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ev-end">End</Label>
              <Input id="ev-end" type="datetime-local" required value={form.end_at} onChange={set("end_at")} />
            </div>
          </div>
          <div className="space-y-2">
            <Label>Repeat</Label>
            <Select value={form.repeat} onValueChange={(v) => v && setForm((f) => ({ ...f, repeat: v as Repeat }))} items={repeatItems}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {repeatItems.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
              </SelectContent>
            </Select>
            {form.repeat !== "none" && (
              <p className="text-xs text-muted-foreground">
                When this task starts, the next occurrence is scheduled automatically with the same duration.
              </p>
            )}
          </div>
          {error && <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form="event-form" disabled={saving}>{saving ? "Saving…" : "Save task"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
