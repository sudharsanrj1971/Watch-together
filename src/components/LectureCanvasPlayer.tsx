import { useEffect, useRef, type RefObject } from 'react';

interface LectureCanvasPlayerProps {
  currentTimeSec: number;
  durationSec: number;
  paused: boolean;
  title: string;
  canvasRef?: RefObject<HTMLCanvasElement | null>;
}

const CHAPTERS = [
  { start: 0, title: '01 · Node Structure & Root Reference', code: 'class TreeNode { val, left, right }' },
  { start: 90, title: '02 · Depth-First Preorder Traversal', code: 'visit(node) -> dfs(left) -> dfs(right)' },
  { start: 195, title: '03 · Breadth-First Level Order Queue', code: 'queue.push(root); while (queue.length)' },
  { start: 320, title: '04 · Balanced Height & O(log n) Lookup', code: 'height = 1 + max(h(left), h(right))' },
];

export function LectureCanvasPlayer({
  currentTimeSec,
  durationSec,
  paused,
  title,
  canvasRef: externalCanvasRef,
}: LectureCanvasPlayerProps) {
  const internalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasRef = externalCanvasRef ?? internalCanvasRef;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Deep studio gradient backdrop matching the Glass Panel video stage
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#2b1b6b');
    grad.addColorStop(0.6, '#0e3a5a');
    grad.addColorStop(1, '#6b1f4a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle radial highlight
    const glow = ctx.createRadialGradient(w * 0.28, h * 0.28, 10, w * 0.28, h * 0.28, w * 0.5);
    glow.addColorStop(0, 'rgba(255,255,255,0.16)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // Current chapter calculation
    const chapter =
      [...CHAPTERS].reverse().find((c) => currentTimeSec >= c.start) ?? CHAPTERS[0];
    const progress = durationSec > 0 ? currentTimeSec / durationSec : 0;

    // Draw interactive Binary Tree nodes synchronized to timestamp
    const nodes = [
      { id: 42, x: w * 0.5, y: h * 0.26, parent: -1 },
      { id: 18, x: w * 0.34, y: h * 0.46, parent: 0 },
      { id: 73, x: w * 0.66, y: h * 0.46, parent: 0 },
      { id: 9, x: w * 0.25, y: h * 0.68, parent: 1 },
      { id: 27, x: w * 0.43, y: h * 0.68, parent: 1 },
      { id: 61, x: w * 0.57, y: h * 0.68, parent: 2 },
      { id: 88, x: w * 0.75, y: h * 0.68, parent: 2 },
    ];

    const activeIdx = Math.floor((currentTimeSec / 3) % nodes.length);

    // Edges
    ctx.lineWidth = 2.5;
    for (let i = 1; i < nodes.length; i++) {
      const n = nodes[i];
      const p = nodes[n.parent];
      ctx.strokeStyle = i === activeIdx ? 'rgba(255, 209, 102, 0.9)' : 'rgba(255, 255, 255, 0.28)';
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(n.x, n.y);
      ctx.stroke();
    }

    // Nodes
    nodes.forEach((n, idx) => {
      const isActive = idx === activeIdx;
      ctx.beginPath();
      ctx.arc(n.x, n.y, isActive ? 26 : 22, 0, Math.PI * 2);
      ctx.fillStyle = isActive
        ? 'rgba(155, 131, 255, 0.92)'
        : idx < activeIdx
          ? 'rgba(74, 222, 128, 0.32)'
          : 'rgba(255, 255, 255, 0.14)';
      ctx.fill();
      ctx.lineWidth = isActive ? 3 : 1.5;
      ctx.strokeStyle = isActive ? '#ffd166' : 'rgba(255, 255, 255, 0.55)';
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = '700 15px ui-monospace, SFMono-Regular, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(n.id), n.x, n.y);
    });

    // Slide topic banner
    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.beginPath();
    ctx.roundRect(w * 0.14, h * 0.78, w * 0.72, 46, 12);
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.font = '600 14px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${chapter.title}  —  ${chapter.code}`, w * 0.5, h * 0.78 + 23);

    // Subtle sync phase indicator if paused vs playing
    if (!paused && progress > 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.font = '500 11px ui-monospace, monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`${title} · Live Synced Stream`, w - 20, 26);
    }
  }, [currentTimeSec, durationSec, paused, title]);

  return (
    <canvas
      ref={canvasRef}
      width={960}
      height={540}
      className="absolute inset-0 h-full w-full object-cover"
      aria-hidden="true"
    />
  );
}
