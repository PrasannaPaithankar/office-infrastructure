import { useCallback, useEffect, useState } from "react"
import { Pencil } from "lucide-react"
import { toast } from "sonner"
import { StatusBadge } from "@/components/StatusBadge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { api, fmtDate, type ClientDetail, type Operator } from "@/lib/api"

type Props = {
  clientId: number | null
  operators: Operator[]
  onClose: () => void
  onEdit: (c: ClientDetail) => void
  onChanged: () => void
}

const DEFAULT = "default"

export default function ClientDetailDialog({ clientId, operators, onClose, onEdit, onChanged }: Props) {
  const [client, setClient] = useState<ClientDetail | null>(null)

  const load = useCallback(() => {
    if (clientId) api.get<ClientDetail>(`/admin/clients/${clientId}`).then(setClient).catch((e) => toast.error(e.message))
    else setClient(null)
  }, [clientId])
  useEffect(load, [load])

  const reassign = async (requestId: number, value: string) => {
    try {
      const r = await api.put<{ moved: number }>(`/admin/clients/${clientId}/requests/${requestId}`, {
        operator_id: value === DEFAULT ? null : Number(value),
      })
      toast.success("Operator changed", r.moved ? { description: `${r.moved} open task(s) moved` } : undefined)
      load()
      onChanged()
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  const items = client
    ? [
        { value: DEFAULT, label: `${client.operator_name} (client default)` },
        ...operators.filter((o) => o.active && o.id !== client.operator_id).map((o) => ({ value: String(o.id), label: o.name })),
      ]
    : []

  return (
    <Dialog open={!!clientId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {client?.name ?? "Loading…"}
            {client && !client.active && <Badge variant="outline">Inactive</Badge>}
          </DialogTitle>
          <DialogDescription>
            {client?.gstin && `GSTIN ${client.gstin} · `}
            {client && `Default operator: ${client.operator_name}`}
            {client?.email && ` · ${client.email}`}
            {client?.phone && ` · ${client.phone}`}
            {client?.notes && ` · ${client.notes}`}
          </DialogDescription>
        </DialogHeader>

        {client && (
          <div className="min-h-0 flex-1 space-y-5 overflow-auto">
            <section className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium">Requests & assigned operator</h3>
                <Button variant="outline" size="sm" onClick={() => onEdit(client)}>
                  <Pencil /> Edit client
                </Button>
              </div>
              <div className="rounded-lg border">
                {client.requests.length === 0 && <p className="p-4 text-sm text-muted-foreground">This client has no requests yet.</p>}
                {client.requests.map((r) => (
                  <div key={r.request_id} className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 last:border-b-0">
                    <div className="flex items-center gap-2">
                      <Badge variant="secondary">{r.name}</Badge>
                      {r.override_operator_id && <span className="text-xs text-amber-700">reassigned</span>}
                    </div>
                    <Select
                      value={r.override_operator_id ? String(r.override_operator_id) : DEFAULT}
                      onValueChange={(v) => v && reassign(r.request_id, v as string)}
                      items={
                        r.override_operator_id && !items.some((i) => i.value === String(r.override_operator_id))
                          ? [...items, { value: String(r.override_operator_id), label: r.operator_name }]
                          : items
                      }
                    >
                      <SelectTrigger size="sm" className="w-full sm:w-60">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {items.map((i) => <SelectItem key={i.value} value={i.value}>{i.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">Changing the operator also moves this client's open items in active task lists.</p>
            </section>

            {Object.keys(client.details).length > 0 && (
              <section className="space-y-2">
                <h3 className="text-sm font-medium">Details</h3>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(client.details).map(([k, v]) => (
                    <span key={k} className="rounded-md bg-muted px-2 py-0.5 text-xs">
                      <span className="text-muted-foreground">{k}:</span> {v}
                    </span>
                  ))}
                </div>
              </section>
            )}

            <section className="space-y-2">
              <h3 className="text-sm font-medium">Recent tasks</h3>
              <div className="rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-3">Task</TableHead>
                      <TableHead className="hidden sm:table-cell">Operator</TableHead>
                      <TableHead>Due</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {client.history.map((h) => (
                      <TableRow key={h.id}>
                        <TableCell className="min-w-28 pl-3 whitespace-normal">
                          <p className="font-medium">{h.task_name}</p>
                          <p className="text-xs text-muted-foreground sm:hidden">{h.operator_name}</p>
                        </TableCell>
                        <TableCell className="hidden text-sm text-muted-foreground sm:table-cell">{h.operator_name}</TableCell>
                        <TableCell className="text-sm whitespace-normal">{fmtDate(h.end_at)}</TableCell>
                        <TableCell><StatusBadge status={h.status} /></TableCell>
                      </TableRow>
                    ))}
                    {client.history.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">No tasks yet.</TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
