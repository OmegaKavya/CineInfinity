// src/components/Signature.jsx
//
// The lemniscate: Kavya Aggarwal's signature mark, shared across MelodAI,
// CineInfinity and the portfolio so the three sites sign themselves the same
// way despite having completely different palettes.
//
// The curve is the Bernoulli lemniscate sampled to a polyline, not eyeballed
// Beziers - two hand-drawn arcs produce tangent rings that touch rather than
// one line that crosses itself. It is a single path so a stroke-dash offset
// can draw it the way a pen would: one unbroken stroke returning to its start.
//
// Nothing here is hard-coded to a colour. The stroke is a gradient between two
// theme tokens, so it re-tints itself when the theme flips, and the glow is a
// token too.
import React, { useEffect, useRef, useState } from "react";
import "./Signature.css";

const PATH =
  "M92.00,30.00L91.96,31.10L91.83,32.19L91.61,33.27L91.32,34.32L90.94,35.34L90.49,36.33L89.97,37.28L89.38,38.19L88.73,39.04L88.02,39.84L87.26,40.58L86.46,41.27L85.62,41.89L84.75,42.45L83.85,42.95L82.92,43.39L81.98,43.77L81.03,44.09L80.07,44.35L79.10,44.55L78.13,44.70L77.17,44.80L76.21,44.84L75.25,44.84L74.31,44.80L73.38,44.71L72.46,44.59L71.56,44.43L70.67,44.23L69.80,44.00L68.94,43.74L68.10,43.45L67.28,43.14L66.48,42.81L65.69,42.45L64.92,42.07L64.17,41.68L63.43,41.26L62.71,40.83L62.00,40.39L61.31,39.94L60.63,39.47L59.96,38.99L59.31,38.51L58.67,38.01L58.04,37.51L57.42,37.00L56.81,36.48L56.21,35.96L55.62,35.43L55.04,34.90L54.46,34.37L53.89,33.83L53.33,33.28L52.76,32.74L52.21,32.20L51.65,31.65L51.10,31.10L50.55,30.55L50.00,30.00L49.45,29.45L48.90,28.90L48.35,28.35L47.79,27.80L47.24,27.26L46.67,26.72L46.11,26.17L45.54,25.63L44.96,25.10L44.38,24.57L43.79,24.04L43.19,23.52L42.58,23.00L41.96,22.49L41.33,21.99L40.69,21.49L40.04,21.01L39.37,20.53L38.69,20.06L38.00,19.61L37.29,19.17L36.57,18.74L35.83,18.32L35.08,17.93L34.31,17.55L33.52,17.19L32.72,16.86L31.90,16.55L31.06,16.26L30.20,16.00L29.33,15.77L28.44,15.57L27.54,15.41L26.62,15.29L25.69,15.20L24.75,15.16L23.79,15.16L22.83,15.20L21.87,15.30L20.90,15.45L19.93,15.65L18.97,15.91L18.02,16.23L17.08,16.61L16.15,17.05L15.25,17.55L14.38,18.11L13.54,18.73L12.74,19.42L11.98,20.16L11.27,20.96L10.62,21.81L10.03,22.72L9.51,23.67L9.06,24.66L8.68,25.68L8.39,26.73L8.17,27.81L8.04,28.90L8.00,30.00L8.04,31.10L8.17,32.19L8.39,33.27L8.68,34.32L9.06,35.34L9.51,36.33L10.03,37.28L10.62,38.19L11.27,39.04L11.98,39.84L12.74,40.58L13.54,41.27L14.38,41.89L15.25,42.45L16.15,42.95L17.08,43.39L18.02,43.77L18.97,44.09L19.93,44.35L20.90,44.55L21.87,44.70L22.83,44.80L23.79,44.84L24.75,44.84L25.69,44.80L26.62,44.71L27.54,44.59L28.44,44.43L29.33,44.23L30.20,44.00L31.06,43.74L31.90,43.45L32.72,43.14L33.52,42.81L34.31,42.45L35.08,42.07L35.83,41.68L36.57,41.26L37.29,40.83L38.00,40.39L38.69,39.94L39.37,39.47L40.04,38.99L40.69,38.51L41.33,38.01L41.96,37.51L42.58,37.00L43.19,36.48L43.79,35.96L44.38,35.43L44.96,34.90L45.54,34.37L46.11,33.83L46.67,33.28L47.24,32.74L47.79,32.20L48.35,31.65L48.90,31.10L49.45,30.55L50.00,30.00L50.55,29.45L51.10,28.90L51.65,28.35L52.21,27.80L52.76,27.26L53.33,26.72L53.89,26.17L54.46,25.63L55.04,25.10L55.62,24.57L56.21,24.04L56.81,23.52L57.42,23.00L58.04,22.49L58.67,21.99L59.31,21.49L59.96,21.01L60.63,20.53L61.31,20.06L62.00,19.61L62.71,19.17L63.43,18.74L64.17,18.32L64.92,17.93L65.69,17.55L66.48,17.19L67.28,16.86L68.10,16.55L68.94,16.26L69.80,16.00L70.67,15.77L71.56,15.57L72.46,15.41L73.38,15.29L74.31,15.20L75.25,15.16L76.21,15.16L77.17,15.20L78.13,15.30L79.10,15.45L80.07,15.65L81.03,15.91L81.98,16.23L82.92,16.61L83.85,17.05L84.75,17.55L85.62,18.11L86.46,18.73L87.26,19.42L88.02,20.16L88.73,20.96L89.38,21.81L89.97,22.72L90.49,23.67L90.94,24.66L91.32,25.68L91.61,26.73L91.83,27.81L91.96,28.90L92.00,30.00Z";

// Drawn on reveal rather than on mount: the mark sits in the footer, so on
// mount it animates where nobody is looking and is already finished by the
// time it is scrolled to.
function useReveal() {
  const ref = useRef(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    if (typeof IntersectionObserver === "undefined") {
      setShown(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShown(true);
          observer.disconnect();
        }
      },
      { threshold: 0.35 }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return [ref, shown];
}

export default function Signature({ label = "Kavya Aggarwal", note }) {
  const [ref, shown] = useReveal();

  return (
    <div className={`sig${shown ? " sig--shown" : ""}`} ref={ref}>
      <svg
        viewBox="0 0 100 60"
        className="sig-mark"
        role="img"
        aria-label="Lemniscate signature mark"
      >
        <defs>
          <linearGradient id="sig-grad-cine" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="var(--sig-a)" />
            <stop offset="48%" stopColor="var(--sig-b)" />
            <stop offset="100%" stopColor="var(--sig-a)" />
          </linearGradient>
        </defs>
        <path d={PATH} className="sig-path" stroke="url(#sig-grad-cine)" />
      </svg>
      <p className="sig-name"><a href="https://aggarwalkavya.web.app">{label}</a></p>
      {note && <p className="sig-note">{note}</p>}
    </div>
  );
}
