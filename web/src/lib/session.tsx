import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react"
import { api, type OperatorUser } from "@/lib/api"

type Session = {
  /** null while loading */
  admin: boolean | null
  adminLogin: (v: Record<string, string>) => Promise<void>
  adminLogout: () => Promise<void>
  /** undefined while loading, null when signed out */
  operator: OperatorUser | null | undefined
  operatorLogin: (v: Record<string, string>) => Promise<void>
  operatorLogout: () => Promise<void>
}

const SessionContext = createContext<Session | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState<boolean | null>(null)
  const [operator, setOperator] = useState<OperatorUser | null | undefined>(undefined)

  useEffect(() => {
    api.get<{ authenticated: boolean }>("/auth/me").then((r) => setAdmin(r.authenticated)).catch(() => setAdmin(false))
    api
      .get<{ authenticated: boolean; operator?: OperatorUser }>("/operator/me")
      .then((r) => setOperator(r.operator ?? null))
      .catch(() => setOperator(null))
  }, [])

  const adminLogin = useCallback(async (v: Record<string, string>) => {
    await api.post("/auth/login", v)
    setAdmin(true)
  }, [])
  const adminLogout = useCallback(async () => {
    await api.post("/auth/logout")
    setAdmin(false)
  }, [])
  const operatorLogin = useCallback(async (v: Record<string, string>) => {
    setOperator(await api.post<OperatorUser>("/operator/login", v))
  }, [])
  const operatorLogout = useCallback(async () => {
    await api.post("/operator/logout")
    setOperator(null)
  }, [])

  const value = useMemo(
    () => ({ admin, adminLogin, adminLogout, operator, operatorLogin, operatorLogout }),
    [admin, adminLogin, adminLogout, operator, operatorLogin, operatorLogout],
  )
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession() {
  const s = useContext(SessionContext)
  if (!s) throw new Error("useSession must be used inside <SessionProvider>")
  return s
}
