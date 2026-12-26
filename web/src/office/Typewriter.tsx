import { useEffect, useState } from "react";

/** Teks muncul huruf demi huruf, seperti dialog film. speed = milidetik per huruf. */
export function Typewriter({ text, speed = 28 }: { text: string; speed?: number }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setN(text.length);
    setN(0);
    const id = setInterval(() => setN((x) => (x >= text.length ? (clearInterval(id), x) : x + 1)), speed);
    return () => clearInterval(id);
  }, [text, speed]);
  return (
    <p aria-label={text}>
      <span aria-hidden>{text.slice(0, n)}</span>
      <i className="firefly" aria-hidden />
      <span className="rest" aria-hidden>
        {text.slice(n)}
      </span>
    </p>
  );
}
