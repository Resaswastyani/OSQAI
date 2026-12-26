// Sisi kiri halaman masuk: logo QDAI dan kantor yang hidup. Tidak memakai data perusahaan.
import { useEffect, useRef, useState } from "react";
import { CORR_Y, faceAngle, SEATS, toWorld } from "./layout.ts";
import { lookFor } from "./look.ts";
import type { OfficeEngine } from "./three/engine.ts";
import type { Person } from "./three/person.ts";
import "./login-office.css";

interface Walker {
  p: Person;
  x: number;
  y: number;
  dir: 1 | -1;
  speed: number;
}

export function LoginOffice() {
  const host = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // panel ini disembunyikan di layar kecil: jangan mengunduh kantor 3D di sana
    if (!host.current?.clientWidth) return;
    let eng: OfficeEngine | undefined;
    let cancelled = false;
    Promise.all([import("./three/engine.ts"), document.fonts.load("700 64px 'Bricolage Grotesque Variable'").catch(() => null)])
      .then(async ([{ OfficeEngine }]) => {
        if (cancelled || !host.current) return;
        const e = await OfficeEngine.create(host.current);
        if (cancelled) return e.dispose();
        eng = e;
        const used = new Set<string>();
        for (const s of SEATS) {
          if (!s.role) continue;
          const p = e.addPerson(s.id, lookFor(s.id, s.role, s.role === "marketing", "", used));
          const w = toWorld(s.x, s.y);
          p.place(w.x, w.z);
          p.heading = p.targetHeading = faceAngle(s.face);
          p.seated = p.typing = true;
        }
        const walkers: Walker[] = (["sales", "ppic", "hr", "purchasing"] as const).map((role, i) => {
          const p = e.addPerson(`jalan-${i}`, lookFor(`jalan-${i}`, role, i === 2, "", used));
          p.carry = ([null, "doc", null, "box"] as const)[i]!;
          p.moving = true;
          return { p, x: 220 + i * 340, y: CORR_Y + (i % 2 ? 20 : -20), dir: i % 2 ? -1 : 1, speed: 52 + i * 5 };
        });
        e.onFrame = (dt) => {
          for (const w of walkers) {
            w.x += w.dir * w.speed * dt;
            if (w.x > 1500 || w.x < 100) {
              w.dir = w.x > 1500 ? -1 : 1;
              w.y = CORR_Y - 20 * w.dir;
            }
            const at = toWorld(w.x, w.y);
            w.p.place(at.x, at.z);
            w.p.targetHeading = (w.dir * Math.PI) / 2;
          }
        };
        e.setLight("dusk", false);
        e.orbit();
        setReady(true);
      })
      .catch((err) => console.warn("Kantor 3D tidak bisa ditampilkan di halaman masuk", err)); // logo tetap tampil
    return () => {
      cancelled = true;
      eng?.dispose();
    };
  }, []);

  return (
    <aside className="auth-side login-office" data-ready={ready}>
      <div className="login-stage" ref={host} aria-hidden />
      <div className="login-brand" role="img" aria-label="QDAI">
        <svg viewBox="0 0 40 40" aria-hidden>
          <circle className="q-ring" cx="19" cy="19" r="13" pathLength={1} transform="rotate(45 19 19)" />
          <path className="q-tail" d="M25.4 25.4 34 34" pathLength={1} />
          <path className="q-gem" d="M19 11.4 21.2 15.8 19 17.7 16.8 15.8Z" />
          <circle className="q-fly" r="1.1" />
        </svg>
        <div className="login-word" aria-hidden>
          {[..."QDAI"].map((c, i) => (
            <span key={c} style={{ animationDelay: `${0.75 + i * 0.09}s` }}>
              {c}
            </span>
          ))}
        </div>
      </div>
    </aside>
  );
}
