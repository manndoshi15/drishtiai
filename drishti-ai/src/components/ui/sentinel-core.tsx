"use client";

import React, { useEffect, useRef } from "react";

export default function SentinelCore() {
  const irisRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleMouseMove = (event: MouseEvent) => {
      const iris = irisRef.current;
      if (!iris) return;
      const eyeball = iris.parentElement;
      if (!eyeball) return;

      const rect = eyeball.getBoundingClientRect();
      const deltaX = event.clientX - (rect.left + rect.width / 2);
      const deltaY = event.clientY - (rect.top + rect.height / 2);
      const maxTravel = rect.width / 4;
      const angle = Math.atan2(deltaY, deltaX);
      const distance = Math.min(Math.hypot(deltaX, deltaY), maxTravel);

      iris.style.transform = `translate(calc(-50% + ${Math.cos(angle) * distance}px), calc(-50% + ${Math.sin(angle) * distance}px))`;
    };

    window.addEventListener("mousemove", handleMouseMove);
    return () => window.removeEventListener("mousemove", handleMouseMove);
  }, []);

  return (
    <div className="sentinel-eye" aria-label="Drishti AI sentinel eye" role="img">
      <div className="sentinel-eyelid">
        <div className="sentinel-eyeball">
          <div className="sentinel-iris" ref={irisRef}>
            <div className="sentinel-pupil"><div className="sentinel-scan-line" /></div>
          </div>
        </div>
      </div>
      <div className="sentinel-details" aria-hidden="true">
        <div className="sentinel-circuit sentinel-circuit-one" />
        <div className="sentinel-circuit sentinel-circuit-two" />
      </div>
    </div>
  );
}
