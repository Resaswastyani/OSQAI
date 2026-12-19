import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { canRead, canWrite, type Module } from "../../../shared/access.ts";
import { api, post, setUnauthorizedHandler } from "./api.ts";
import type { User } from "./types.ts";

type AuthState =
  | { status: "loading" }
  | { status: "setup"; company: string }
  | { status: "guest"; company: string }
  | { status: "in"; user: User; company: string };

interface AuthApi {
  state: AuthState;
  user: User | null;
  company: string;
  login(email: string, password: string): Promise<void>;
  setup(input: { name: string; email: string; password: string; phone?: string }): Promise<void>;
  logout(): Promise<void>;
  refresh(): Promise<void>;
  can(m: Module): boolean;
  canEdit(m: Module): boolean;
}

const Ctx = createContext<AuthApi | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: "loading" });

  const refresh = useCallback(async () => {
    const s = await api<{ needsSetup: boolean; company: string }>("/setup");
    if (s.needsSetup) return setState({ status: "setup", company: s.company });
    try {
      const user = await api<User>("/me");
      setState({ status: "in", user, company: s.company });
    } catch {
      setState({ status: "guest", company: s.company });
    }
  }, []);

  useEffect(() => {
    refresh().catch(() => setState({ status: "guest", company: "" }));
    setUnauthorizedHandler(() => setState((s) => (s.status === "in" ? { status: "guest", company: s.company } : s)));
  }, [refresh]);

  const value = useMemo<AuthApi>(() => {
    const user = state.status === "in" ? state.user : null;
    const company = state.status === "loading" ? "" : state.company;
    return {
      state,
      user,
      company,
      async login(email, password) {
        const u = await post<User>("/auth/login", { email, password });
        setState({ status: "in", user: u, company });
      },
      async setup(input) {
        const u = await post<User>("/setup", input);
        setState({ status: "in", user: u, company });
      },
      async logout() {
        await post("/auth/logout").catch(() => undefined);
        setState({ status: "guest", company });
      },
      refresh,
      can: (m) => Boolean(user && canRead(user.role, m)),
      canEdit: (m) => Boolean(user && canWrite(user.role, m)),
    };
  }, [state, refresh]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth di luar AuthProvider");
  return v;
}

/** Hanya dipakai di halaman yang sudah login. */
export function useMe(): User {
  const { user } = useAuth();
  if (!user) throw new Error("Belum login");
  return user;
}
