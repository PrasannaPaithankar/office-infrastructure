export class ApiError extends Error {
  status: number
  details?: string[]
  constructor(message: string, status: number, details?: string[]) {
    super(message)
    this.status = status
    this.details = details
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData
  const res = await fetch(`/api${url}`, {
    method,
    credentials: "same-origin",
    headers: body && !isForm ? { "Content-Type": "application/json" } : undefined,
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(data.error || res.statusText, res.status, data.details)
  return data as T
}

export const api = {
  get: <T>(url: string) => request<T>("GET", url),
  post: <T>(url: string, body?: unknown) => request<T>("POST", url, body),
  put: <T>(url: string, body?: unknown) => request<T>("PUT", url, body),
  patch: <T>(url: string, body?: unknown) => request<T>("PATCH", url, body),
  del: <T>(url: string) => request<T>("DELETE", url),
}

export type Operator = { id: number; name: string; username: string; email: string | null; active: number; open_tasks: number }
export type OperatorUser = { id: number; name: string; username: string; email: string | null }

export type EventStatus = "scheduled" | "active" | "closed"
export type TaskStatus = "pending" | "open" | "completed" | "incomplete"

export type EventSummary = {
  id: number
  name: string
  description: string
  start_at: string
  end_at: string
  status: EventStatus
  dispatched_at: string | null
  closed_at: string | null
  total: number
  open: number
  completed: number
  incomplete: number
  operators: number
}

export type EventTask = {
  id: number
  client_name: string
  operator_name: string
  operator_username: string
  details: Record<string, string>
  status: TaskStatus
  completed_at: string | null
}

export type EventDetail = EventSummary & { tasks: EventTask[] }

export type TaskList = {
  id: number
  name: string
  description: string
  start_at: string
  end_at: string
  status: EventStatus
  tasks: { id: number; client_name: string; details: Record<string, string>; status: TaskStatus; completed_at: string | null }[]
}

export type Notification = {
  id: number
  kind: "assigned" | "reminder" | "report"
  title: string
  body: string
  created_at: string
}

export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })

/** ISO -> value for <input type="datetime-local"> in local time */
export const toLocalInput = (iso: string) => {
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

export const detailText = (details: Record<string, string>) =>
  Object.entries(details).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`)
