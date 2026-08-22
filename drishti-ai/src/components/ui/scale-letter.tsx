"use client";

// Adapted from a shadcn-registry snippet (scale-letter). Two changes
// from the pasted original:
// 1. The original hardcoded text="Hover Me" with no way to pass real
//    content, and owned its own full-viewport demo layout. Replaced
//    with `text`/`className`/`letterClassName` props so a caller (see
//    orbiting-circles-02.tsx) controls what it says, where it sits, and
//    how big it is, instead of getting a fixed demo page.
// 2. The original synced light/dark via an `html.dark` selector and a
//    private --th-* CSS variable set in a <style jsx global> block --
//    this project's theme toggle sets `data-theme="dark"` on <html>
//    (see ThemeProvider.tsx), not a `.dark` class, and already exposes
//    --color-text per theme (globals.css). Color is inherited from
//    whatever text/opacity classes the caller passes instead of
//    maintaining a second, parallel color system.
import * as React from "react";
import { cn } from "@/lib/utils";

interface LetterHoverEffectProps {
  /** Text to render, one hoverable letter at a time. */
  text?: string;
  /** Classes for the outer wrapper (color, opacity, alignment...). */
  className?: string;
  /** Classes for each letter span (font size/weight). */
  letterClassName?: string;
}

export default function LetterHoverEffect({
  text = "Hover Me",
  className,
  letterClassName,
}: LetterHoverEffectProps) {
  const [hoveredIndex, setHoveredIndex] = React.useState<number>(-1);

  const getLetterStyle = (index: number): React.CSSProperties => {
    const isHovered = hoveredIndex === index;
    const distance = hoveredIndex >= 0 ? Math.abs(index - hoveredIndex) : 0;

    let scale = 1;
    let translateY = 0;
    let rotateX = 0;
    let brightness = 1;

    if (hoveredIndex >= 0) {
      if (isHovered) {
        scale = 1.4;
        translateY = -20;
        rotateX = -15;
        brightness = 1.3;
      } else if (distance === 1) {
        scale = 1.2;
        translateY = -10;
        rotateX = -8;
        brightness = 1.15;
      } else if (distance === 2) {
        scale = 1.1;
        translateY = -5;
        rotateX = -4;
        brightness = 1.08;
      }
    }

    return {
      transform: `
        perspective(1000px)
        translateY(${translateY}px)
        rotateX(${rotateX}deg)
        scale(${scale})
        translateZ(${isHovered ? 30 : distance <= 2 ? 15 : 0}px)
      `,
      filter: `brightness(${brightness})`,
      textShadow:
        distance <= 2 ? "0 2px 6px rgba(0,0,0,0.15)" : "0 1px 2px rgba(0,0,0,0.08)",
      transition: "all 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275)",
      zIndex: isHovered ? 10 : distance <= 2 ? 5 : 1,
      marginRight: "0.1em",
    };
  };

  return (
    <div className={cn("select-none", className)}>
      <span className="inline-flex flex-wrap justify-center">
        {text.split("").map((letter, index) => (
          <span
            key={index}
            className={cn("relative inline-block cursor-default", letterClassName)}
            style={getLetterStyle(index)}
            onMouseEnter={() => setHoveredIndex(index)}
            onMouseLeave={() => setHoveredIndex(-1)}
          >
            {letter === " " ? " " : letter}
          </span>
        ))}
      </span>
    </div>
  );
}
