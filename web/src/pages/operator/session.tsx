import { useCallback, useEffect, useState } from "react"
import { UserRound } from "lucide-react"
import LoginCard from "@/components/LoginCard"
import { api, type OperatorUser } from "@/lib/api"

export function useOperatorSession() {
  const [operator, setOperator] = useState<OperatorUser | null | undefined>(undefined)

  useEffect(() => {
    api
      .get<{ authenticated: boolean; operator?: OperatorUser }>("/operator/me")
      .then((r) => setOperator(r.operator ?? null))
      .catch(() => setOperator(null))
  }, [])

  const login = useCallback(async (v: Record<string, string>) => {
    setOperator(await api.post<OperatorUser>("/operator/login", v))
  }, [])

  const logout = useCallback(async () => {
    await api.post("/operator/logout")
    setOperator(null)
  }, [])

  return { operator, login, logout, loading: operator === undefined }
}

export function OperatorLogin({ onLogin }: { onLogin: (v: Record<string, string>) => Promise<void> }) {
  return (
    <LoginCard
      icon={UserRound}
      title="Operator sign in"
      description="Use the username and password provided by your admin."
      fields={[
        { name: "username", label: "Username", autoComplete: "username" },
        { name: "password", label: "Password", type: "password", autoComplete: "current-password" },
      ]}
      onSubmit={onLogin}
    />
  )
}
