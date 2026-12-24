import { useRef, useState } from "react"
import { RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"

export type Email = { subject: string; body: string }

type StatusLike = { filed: boolean; status: string; dof?: string | null } | null
export type EmailRow = {
  name: string
  gstin: string
  email: string
  phone: string
  operator_name: string
  operator_email: string | null
  operator_phone: string | null
  gstr1: StatusLike
  gstr3b: StatusLike
}

export const FIELDS: { key: string; label: string }[] = [
  { key: "client_name", label: "Client name" },
  { key: "gstin", label: "GSTIN" },
  { key: "period", label: "Period" },
  { key: "gstr1_status", label: "GSTR-1 status" },
  { key: "gstr3b_status", label: "GSTR-3B status" },
  { key: "operator_name", label: "Operator name" },
  { key: "operator_phone", label: "Operator phone" },
  { key: "operator_email", label: "Operator email" },
]

const DEFAULT: Email = {
  subject: "GST returns for {{period}} – {{client_name}}",
  body: `Dear {{client_name}},

As per the GST portal, the returns for {{period}} (GSTIN {{gstin}}) are:
  • GSTR-1: {{gstr1_status}}
  • GSTR-3B: {{gstr3b_status}}

Please share the required details and documents at the earliest so we can file them before the due date.

Regards,
{{operator_name}}
{{operator_phone}}`,
}

const STORE = "gst-email-template"
export function loadTemplate(): Email {
  try {
    const t = JSON.parse(localStorage.getItem(STORE) ?? "")
    if (typeof t?.subject === "string" && typeof t?.body === "string") return t
  } catch {
    /* fall through */
  }
  return DEFAULT
}
export const saveTemplate = (t: Email) => localStorage.setItem(STORE, JSON.stringify(t))

const statusText = (s: StatusLike) => (!s ? "Not checked" : s.filed ? `Filed${s.dof ? ` on ${s.dof}` : ""}` : s.status)

export function render(t: Email, r: EmailRow, period: string): Email {
  const vals: Record<string, string> = {
    client_name: r.name,
    gstin: r.gstin,
    period,
    gstr1_status: statusText(r.gstr1),
    gstr3b_status: statusText(r.gstr3b),
    operator_name: r.operator_name ?? "",
    operator_phone: r.operator_phone ?? "",
    operator_email: r.operator_email ?? "",
  }
  const fill = (s: string) => s.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k: string) => vals[k] ?? m)
  return { subject: fill(t.subject), body: fill(t.body) }
}

/** Subject + body inputs with chips that insert {{fields}} at the cursor. */
function EmailEditor({ value, onChange }: { value: Email; onChange: (v: Email) => void }) {
  const subjectRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const last = useRef<"subject" | "body">("body")

  const insert = (key: string) => {
    const which = last.current
    const el = which === "subject" ? subjectRef.current : bodyRef.current
    const text = value[which]
    const token = `{{${key}}}`
    const start = el?.selectionStart ?? text.length
    const end = el?.selectionEnd ?? text.length
    onChange({ ...value, [which]: text.slice(0, start) + token + text.slice(end) })
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + token.length, start + token.length)
    })
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="em-subject">Subject</Label>
        <Input
          id="em-subject"
          ref={subjectRef}
          value={value.subject}
          onFocus={() => (last.current = "subject")}
          onChange={(e) => onChange({ ...value, subject: e.target.value })}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="em-body">Body</Label>
        <Textarea
          id="em-body"
          ref={bodyRef}
          rows={12}
          className="max-h-[45vh] font-mono text-base sm:text-xs"
          value={value.body}
          onFocus={() => (last.current = "body")}
          onChange={(e) => onChange({ ...value, body: e.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <p className="text-xs text-muted-foreground">Insert field at cursor</p>
        <div className="flex flex-wrap gap-1.5">
          {FIELDS.map((f) => (
            <button
              key={f.key}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insert(f.key)}
              className="inline-flex h-6 items-center rounded-full border bg-background px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

export function TemplateDialog({ open, onOpenChange, onSave }: { open: boolean; onOpenChange: (o: boolean) => void; onSave: (t: Email) => void }) {
  const [t, setT] = useState<Email>(loadTemplate)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Draft email</DialogTitle>
          <DialogDescription>Fields like client name are filled in per client. Click a client in the list afterwards to tweak just their email.</DialogDescription>
        </DialogHeader>
        <EmailEditor value={t} onChange={setT} />
        <DialogFooter className="sm:justify-between">
          <Button variant="ghost" onClick={() => setT(DEFAULT)}>
            <RotateCcw /> Default text
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button
              disabled={!t.subject.trim() || !t.body.trim()}
              onClick={() => {
                saveTemplate(t)
                onSave(t)
                onOpenChange(false)
              }}
            >
              Use template
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Edit one client's email; `initial` is already rendered from the template. Remount (key) per client. */
export function ClientEmailDialog({
  row,
  initial,
  edited,
  onSave,
  onReset,
  onClose,
}: {
  row: EmailRow | null
  initial: Email
  edited: boolean
  onSave: (e: Email) => void
  onReset: () => void
  onClose: () => void
}) {
  const [v, setV] = useState(initial)

  return (
    <Dialog open={!!row} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Email to {row?.name}</DialogTitle>
          <DialogDescription>{row?.email || "No email address on file for this client."}</DialogDescription>
        </DialogHeader>
        <EmailEditor value={v} onChange={setV} />
        <DialogFooter className="sm:justify-between">
          <Button variant="ghost" disabled={!edited} onClick={onReset}>
            <RotateCcw /> Use template
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button disabled={!v.subject.trim() || !v.body.trim()} onClick={() => onSave(v)}>Save for this client</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
