"use client";

// The log in, sign-up and first setup screens: the form on one side and a sunrise made of dots on the other.
// The split layout comes from Omniscient's sign-up. The scene is drawn live by lib/sunriseShader.ts, with no image files.

import { useEffect, useRef, useState } from "react";
import { FRAGMENT, VERTEX } from "@/lib/sunriseShader";
import { dotGap, points, riseAt } from "@/lib/sunrise";
import { Mark } from "./icons";

function start(canvas: HTMLCanvasElement, glow: HTMLElement | null, risen: boolean): (() => void) | null {
  const gl = canvas.getContext("webgl", { antialias: false, powerPreference: "low-power" });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  const point = gl.getAttribLocation(program, "a");
  gl.enableVertexAttribArray(point);
  gl.vertexAttribPointer(point, 3, gl.FLOAT, false, 0, 0);
  const at = { size: gl.getUniformLocation(program, "u_size"), dpr: gl.getUniformLocation(program, "u_dpr"), gap: gl.getUniformLocation(program, "u_gap"), time: gl.getUniformLocation(program, "u_time"), rise: gl.getUniformLocation(program, "u_rise") };

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  let frame = 0;
  let clock = 0;
  let last = 0;
  let count = 0;
  let shape = "";

  const draw = () => {
    const w = Math.max(1, canvas.clientWidth);
    const h = Math.max(1, canvas.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (shape !== `${w} ${h} ${dpr}`) {
      shape = `${w} ${h} ${dpr}`;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
      const all = points(w, h);
      gl.bufferData(gl.ARRAY_BUFFER, all, gl.STATIC_DRAW);
      count = all.length / 3;
      gl.uniform2f(at.size, w, h);
      gl.uniform1f(at.dpr, dpr);
      gl.uniform1f(at.gap, dotGap(h));
    }
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(at.time, clock);
    const rise = risen || still.matches ? 1 : riseAt(clock);
    gl.uniform1f(at.rise, rise);
    // The soft light behind the dots comes up with the sun.
    glow?.style.setProperty("--rise", rise.toFixed(3));
    gl.drawArrays(gl.POINTS, 0, count);
  };
  const tick = (now: number) => {
    frame = requestAnimationFrame(tick);
    const gap = last ? now - last : 33;
    // About 30 pictures a second is plenty for calm water, and it saves battery.
    if (gap < 30) return;
    last = now;
    clock += Math.min(gap, 100) / 1000;
    draw();
  };
  const run = () => {
    cancelAnimationFrame(frame);
    last = 0;
    if (still.matches) draw();
    else if (!document.hidden) frame = requestAnimationFrame(tick);
  };

  const size = new ResizeObserver(draw);
  size.observe(canvas);
  document.addEventListener("visibilitychange", run);
  still.addEventListener("change", run);
  run();
  return () => {
    cancelAnimationFrame(frame);
    size.disconnect();
    document.removeEventListener("visibilitychange", run);
    still.removeEventListener("change", run);
  };
}

function Scene({ risen }: { risen: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const glow = useRef<HTMLDivElement>(null);
  const [flat, setFlat] = useState(false);
  useEffect(() => {
    if (!canvas.current) return;
    const el = canvas.current;
    const stop = start(el, glow.current, risen);
    if (!stop) {
      setFlat(true);
      return;
    }
    // The browser can take the graphics card away (a sleeping laptop, too many tabs). Show the simple version then.
    const lost = () => {
      stop();
      setFlat(true);
    };
    el.addEventListener("webglcontextlost", lost);
    return () => {
      el.removeEventListener("webglcontextlost", lost);
      stop();
    };
  }, [risen]);
  if (flat) return <div className="sun-flat" />;
  return (
    <>
      <div ref={glow} className="sun-glow" />
      <div className="sun-sea" />
      <canvas ref={canvas} className="sun-live" />
    </>
  );
}

export function SunriseLayout({ risen = false, foot, children }: { /** Start with the sun already up, on the screen after sign-up. */ risen?: boolean; foot?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="dawn">
      <section className="dawn-form">
        <div className="dawn-brand">
          <Mark />
          <span>Morning Telos</span>
        </div>
        <div className="auth-card dawn-card">{children}</div>
        <div className="dawn-foot">{foot}</div>
      </section>
      <aside className="dawn-scene">
        <Scene risen={risen} />
        <p className="dawn-words">
          Good morning.
          <span>Meet the AI assistant for your whole company.</span>
        </p>
      </aside>
    </div>
  );
}
