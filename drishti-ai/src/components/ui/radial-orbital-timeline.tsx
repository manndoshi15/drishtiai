"use client";

import { useEffect, useRef, useState, type ElementType, type MouseEvent } from "react";
import { ArrowRight, Link as LinkIcon, Zap } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export interface TimelineItem {
  id: number;
  title: string;
  date: string;
  content: string;
  category: string;
  icon: ElementType;
  relatedIds: number[];
  status: "completed" | "in-progress" | "pending";
  energy: number;
}

export default function RadialOrbitalTimeline({ timelineData }: { timelineData: TimelineItem[] }) {
  const [expandedItems, setExpandedItems] = useState<Record<number, boolean>>({});
  const [rotationAngle, setRotationAngle] = useState(0);
  const [autoRotate, setAutoRotate] = useState(true);
  const [pulseEffect, setPulseEffect] = useState<Record<number, boolean>>({});
  const [activeNodeId, setActiveNodeId] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!autoRotate) return;
    const timer = setInterval(() => setRotationAngle((angle) => Number(((angle + 0.3) % 360).toFixed(3))), 50);
    return () => clearInterval(timer);
  }, [autoRotate]);

  const relatedItems = (id: number) => timelineData.find((item) => item.id === id)?.relatedIds ?? [];
  const toggleItem = (id: number) => {
    const opening = !expandedItems[id];
    const next = Object.fromEntries(timelineData.map((item) => [item.id, item.id === id && opening]));
    setExpandedItems(next);
    setActiveNodeId(opening ? id : null);
    setAutoRotate(!opening);
    setPulseEffect(opening ? Object.fromEntries(relatedItems(id).map((relatedId) => [relatedId, true])) : {});
    if (opening) {
      const index = timelineData.findIndex((item) => item.id === id);
      setRotationAngle(270 - (index / timelineData.length) * 360);
    }
  };

  const handleContainerClick = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === containerRef.current) {
      setExpandedItems({});
      setActiveNodeId(null);
      setPulseEffect({});
      setAutoRotate(true);
    }
  };

  return (
    <div ref={containerRef} onClick={handleContainerClick} className="relative min-h-[600px] w-full overflow-hidden bg-[radial-gradient(circle_at_center,var(--color-panel),var(--color-lane)_58%,transparent)]">
      <div className="absolute inset-0 bg-[linear-gradient(rgba(181,115,15,0.035)_1px,transparent_1px),linear-gradient(90deg,rgba(181,115,15,0.035)_1px,transparent_1px)] bg-[size:28px_28px]" aria-hidden="true" />
      <div className="absolute left-1/2 top-1/2 h-[min(72vw,400px)] w-[min(72vw,400px)] -translate-x-1/2 -translate-y-1/2 rounded-full border border-accent/20" />
      <div className="absolute left-1/2 top-1/2 z-10 flex h-24 w-24 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-accent/50 bg-accent-soft shadow-[0_0_45px_rgba(181,115,15,0.28)]">
        <div className="text-center"><span className="block font-mono text-[9px] font-semibold uppercase tracking-[0.2em] text-accent">What is</span><span className="block text-base font-bold text-text">detected?</span></div>
      </div>
      {timelineData.map((item, index) => {
        const angle = ((index / timelineData.length) * 360 + rotationAngle) % 360;
        const radians = (angle * Math.PI) / 180;
        const radius = 200;
        const expanded = expandedItems[item.id];
        const related = activeNodeId !== null && relatedItems(activeNodeId).includes(item.id);
        const Icon = item.icon;
        return (
          <div key={item.id} className="absolute left-1/2 top-1/2 transition-all duration-700" style={{ transform: `translate(${Math.cos(radians) * radius}px, ${Math.sin(radians) * radius}px)`, zIndex: expanded ? 20 : Math.round(10 + 5 * Math.cos(radians)), opacity: expanded ? 1 : Math.max(0.55, 0.55 + 0.45 * ((1 + Math.sin(radians)) / 2)) }}>
            <button type="button" aria-label={`Show detection: ${item.title}`} onClick={(event) => { event.stopPropagation(); toggleItem(item.id); }} className={`group relative flex -translate-x-1/2 -translate-y-1/2 flex-col items-center ${pulseEffect[item.id] ? "animate-pulse" : ""}`}>
              <span className={`flex h-12 w-12 items-center justify-center rounded-full border-2 transition-all ${expanded ? "scale-125 border-accent bg-accent text-bg" : related ? "border-accent bg-accent-soft text-accent" : "border-accent/40 bg-panel text-accent"}`}><Icon size={18} /></span>
              <span className={`mt-2 whitespace-nowrap text-center text-[11px] font-medium ${expanded ? "text-text" : "text-dim"}`}>{item.title}</span>
            </button>
            {expanded && <Card className="absolute left-1/2 top-16 w-64 -translate-x-1/2 border-accent/30 bg-panel/95 shadow-xl backdrop-blur-lg"><CardHeader className="pb-2"><div className="flex items-center justify-between gap-2"><Badge variant="secondary">{item.category}</Badge><span className="font-mono text-[10px] text-dim">{item.date}</span></div><CardTitle className="mt-2 text-sm">{item.title}</CardTitle></CardHeader><CardContent className="text-xs text-dim"><p>{item.content}</p><div className="mt-4 border-t border-line pt-3"><div className="mb-1 flex justify-between"><span className="flex items-center"><Zap size={10} className="mr-1" />Detection signal</span><span className="font-mono">{item.energy}%</span></div><div className="h-1 overflow-hidden rounded-full bg-line"><div className="h-full bg-accent" style={{ width: `${item.energy}%` }} /></div></div>{item.relatedIds.length > 0 && <div className="mt-4 border-t border-line pt-3"><div className="mb-2 flex items-center text-[10px] uppercase tracking-wider text-dim"><LinkIcon size={10} className="mr-1" />Related signals</div><div className="flex flex-wrap gap-1">{item.relatedIds.map((relatedId) => <Button key={relatedId} variant="outline" size="sm" className="h-6 px-2 py-0 text-[10px]" onClick={(event) => { event.stopPropagation(); toggleItem(relatedId); }}>{timelineData.find((relatedItem) => relatedItem.id === relatedId)?.title}<ArrowRight size={8} className="ml-1" /></Button>)}</div></div>}</CardContent></Card>}
          </div>
        );
      })}
    </div>
  );
}