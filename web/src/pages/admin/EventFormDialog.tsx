import { useEffect, useState } from "react"
import { Download, FileSpreadsheet } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { api, ApiError, toLocalInput, type EventSummary } from "@/lib/api"

type Props = {
  open: boolean
  event: EventSummary | null
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}

const TEMPLATE = "Client Name,Operator,Phone,Account Number,Notes\nAcme Corp,jdoe,+1 555 0100,AC-1001,Quarterly review\n"

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([TEMPLATE], { type: "text/csv" }))
  const a = Object.assign(document.createElement("a"), { href: url, download: "event-clients-template.csv" })
  a.click()
  URL.revokeObjectURL(url)
}

export default function EventFormDialog({ open, event, onOpenChange, onSaved }: Props) {
  const [id, setId] = useState<number | null>(null)
  const [form, setForm] = useState({ name: "", description: "", start_at: "", end_at: "" })
  const [file, setFile] = useState<File | null>(null)
  const [errors, setErrors] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  const locked = !!event && event.status !== "scheduled"

  useEffect(() => {
    if (!open) return
    setId(event?.id ?? null)
    setForm(
      event
        ? { name: event.name, description: event.description, start_at: toLocalInput(event.start_at), end_at: toLocalInput(event.end_at) }
        : { name: "", description: "", start_at: "", end_at: "" },
    )
    setFile(null)
    setErrors([])
  }, [open, event])

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrors([])
    if (!id && !file) return setErrors(["Please attach the client CSV/Excel file."])
    setSaving(true)
    try {
      const body = { ...form, start_at: new Date(form.start_at).toISOString(), end_at: new Date(form.end_at).toISOString() }
      let eventId = id
      if (eventId) await api.put(`/admin/events/${eventId}`, body)
      else {
        eventId = (await api.post<{ id: number }>("/admin/events", body)).id
        setId(eventId)
      }
      if (file) {
        const fd = new FormData()
        fd.append("file", file)
        const r = await api.post<{ imported: number; operators: number }>(`/admin/events/${eventId}/upload`, fd)
        toast.success(`Imported ${r.imported} client(s) for ${r.operators} operator(s)`)
      } else toast.success("Event saved")
      onSaved()
      onOpenChange(false)
    } catch (err) {
      const e = err as ApiError
      setErrors([e.message, ...(e.details ?? [])])
      onSaved()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{id ? "Edit event" : "New event"}</DialogTitle>
          <DialogDescription>
            Operators see their task list from the start time. Open tasks trigger reminders at the end time.
          </DialogDescription>
        </DialogHeader>
        <form id="event-form" onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="ev-name">Event name</Label>
            <Input id="ev-name" required value={form.name} onChange={set("name")} placeholder="Q1 Client Outreach" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ev-desc">Description</Label>
            <Textarea id="ev-desc" rows={2} value={form.description} onChange={set("description")} placeholder="Optional" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="ev-start">Start</Label>
              <Input id="ev-start" type="datetime-local" required value={form.start_at} onChange={set("start_at")} disabled={locked} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ev-end">End</Label>
              <Input id="ev-end" type="datetime-local" required value={form.end_at} onChange={set("end_at")} />
            </div>
          </div>
          {!locked && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="ev-file">Clients file {id && <span className="font-normal text-muted-foreground">(replaces existing)</span>}</Label>
                <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={downloadTemplate}>
                  <Download /> Template
                </Button>
              </div>
              <label
                htmlFor="ev-file"
                className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed p-3 text-sm transition-colors hover:bg-muted/50"
              >
                <FileSpreadsheet className="size-5 text-muted-foreground" />
                <span className={file ? "" : "text-muted-foreground"}>{file ? file.name : "Choose a .csv or .xlsx file"}</span>
              </label>
              <input id="ev-file" type="file" accept=".csv,.xlsx" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <p className="text-xs text-muted-foreground">
                Required columns: <b>Client Name</b>, <b>Operator</b> (username, name or email). All other columns are shown as task details.
              </p>
            </div>
          )}
          {errors.length > 0 && (
            <div className="max-h-40 overflow-auto rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              <p className="font-medium">{errors[0]}</p>
              {errors.length > 1 && (
                <ul className="mt-1 list-disc pl-5 text-xs">
                  {errors.slice(1).map((e) => <li key={e}>{e}</li>)}
                </ul>
              )}
            </div>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form="event-form" disabled={saving}>{saving ? "Saving…" : "Save event"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
