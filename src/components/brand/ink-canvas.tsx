"use client";

import { useEffect, useRef } from "react";

import { frameLoop, reducedMotion } from "@/lib/spring";

const DROPS = 10;

const VERT = "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}";
/** Ink in water: warped noise cut at a level, with the visitor's drops added to the same field so they merge. */
const FRAG = `precision highp float;
uniform vec2 r;uniform float t;uniform vec3 d[${DROPS}];
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);
return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float f(vec2 p){return n(p)*.62+n(p*2.1+7.)*.27+n(p*4.7+3.)*.11;}
void main(){
 vec2 p=gl_FragCoord.xy/r.x;
 // Short, wide panels see more of the ink, so they are never one flat colour.
 vec2 q=p*1.25*clamp(r.x/r.y*.8,1.,2.)+vec2(0.,-t*.035);
 vec2 w=vec2(f(q*1.5+t*.05),f(q*1.5+vec2(5.2,1.3)-t*.04));
 float v=f(q+w*1.15+vec2(t*.02,0.));
 for(int i=0;i<${DROPS};i++){vec2 e=p-d[i].xy+(w-.5)*.12;v+=d[i].z*exp(-dot(e,e)*42.);}
 float body=smoothstep(.555,.572,v);
 float ring=smoothstep(.405,.417,v)*(1.-smoothstep(.436,.45,v))*smoothstep(.45,.75,n(q*.9+11.));
 float depth=smoothstep(.555,.74,v);
 vec3 c=mix(vec3(.24,.14,.62),vec3(.45,.31,.92),depth);
 c=mix(vec3(.86,.80,1.),c,smoothstep(.565,.615,v));
 vec3 bg=vec3(.035,.027,.055)+vec3(.20,.12,.42)*smoothstep(.40,.56,v);
 gl_FragColor=vec4(mix(mix(bg,vec3(.70,.58,1.),ring),c,body),1.);
}`;

/** The living panel: ink that drifts on its own and pools under the pointer. Sleeps while off screen. */
export function InkCanvas() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const host = canvas?.parentElement;
    const gl = canvas?.getContext("webgl", { antialias: false, powerPreference: "low-power" });
    if (!canvas || !host || !gl) return;
    const program = gl.createProgram()!;
    for (const [type, src] of [
      [gl.VERTEX_SHADER, VERT],
      [gl.FRAGMENT_SHADER, FRAG],
    ] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(program, s);
    }
    gl.linkProgram(program);
    // Without a working shader the panel keeps its CSS gradient.
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.bindAttribLocation(program, 0, "a");
    const a = gl.getAttribLocation(program, "a");
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    const uR = gl.getUniformLocation(program, "r");
    const uT = gl.getUniformLocation(program, "t");
    const uD = gl.getUniformLocation(program, "d");

    const drops = new Float32Array(DROPS * 3);
    const target = new Float32Array(DROPS);
    let next = 0;
    // A different spot in the ink on every page.
    let time = 40 + Math.random() * 600;
    let visible = false;
    const draw = () => {
      gl.uniform2f(uR, canvas.width, canvas.height);
      gl.uniform1f(uT, time);
      gl.uniform3fv(uD, drops);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    /** Share of the panel covered in ink, read from a few rows of the frame just drawn. */
    const inked = () => {
      const row = new Uint8Array(canvas.width * 4);
      let n = 0;
      for (let i = 1; i < 6; i++) {
        gl.readPixels(0, Math.floor((canvas.height * i) / 6), canvas.width, 1, gl.RGBA, gl.UNSIGNED_BYTE, row);
        for (let x = 1; x < row.length; x += 4) if (row[x] > 110) n++;
      }
      return n / (canvas.width * 5);
    };
    let placed = false;
    const loop = frameLoop((dt) => {
      time += dt;
      for (let i = 0; i < DROPS; i++) {
        // Drops swell quickly, float up and dissolve.
        target[i] *= Math.exp(-dt * 0.9);
        drops[i * 3 + 2] += (target[i] - drops[i * 3 + 2]) * Math.min(1, dt * 7);
        drops[i * 3 + 1] += dt * 0.03;
      }
      draw();
      return visible;
    });

    const size = () => {
      // Soft shapes: one device pixel per CSS pixel is enough and keeps it cheap.
      canvas.width = Math.max(1, canvas.clientWidth);
      canvas.height = Math.max(1, canvas.clientHeight);
      gl.viewport(0, 0, canvas.width, canvas.height);
      draw();
      // Open on a spot that shows both ink and dark, not a flat one.
      for (let i = 0; !placed && canvas.width > 1 && i < 12; i++) {
        const share = inked();
        if (share > 0.3 && share < 0.7) break;
        time += 23;
        draw();
      }
      placed ||= canvas.width > 1;
    };
    const ro = new ResizeObserver(size);
    ro.observe(canvas);
    if (reducedMotion()) return () => ro.disconnect();

    const drop = (e: PointerEvent, force: number) => {
      const b = canvas.getBoundingClientRect();
      drops[next * 3] = (e.clientX - b.left) / b.width;
      drops[next * 3 + 1] = (b.bottom - e.clientY) / b.width;
      drops[next * 3 + 2] = 0;
      target[next] = force;
      next = (next + 1) % DROPS;
    };
    let last = { x: -99, y: -99 };
    const move = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - last.x, e.clientY - last.y) < 34) return;
      last = { x: e.clientX, y: e.clientY };
      drop(e, 0.17);
    };
    const down = (e: PointerEvent) => drop(e, 0.6);
    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) loop.wake();
    });
    io.observe(canvas);
    host.addEventListener("pointermove", move, { passive: true });
    host.addEventListener("pointerdown", down, { passive: true });
    return () => {
      loop.stop();
      ro.disconnect();
      io.disconnect();
      host.removeEventListener("pointermove", move);
      host.removeEventListener("pointerdown", down);
    };
  }, []);

  return <canvas ref={ref} aria-hidden className="absolute inset-0 size-full" />;
}
