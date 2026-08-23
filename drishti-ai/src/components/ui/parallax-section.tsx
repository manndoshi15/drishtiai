"use client";

import { motion, useReducedMotion, useScroll, useTransform } from "framer-motion";
import { useRef } from "react";

export default function ParallaxSection({
  children,
  className = "",
  clipReveal = false,
}: {
  children: React.ReactNode;
  className?: string;
  clipReveal?: boolean;
}) {
  const sectionRef = useRef<HTMLElement>(null);
  const reduce = useReducedMotion();

  // Scroll tracking matching the parallax-scroll-feature-section behavior:
  // target starts when entering viewport ("start end") until reaching center ("center start")
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start end", "center start"],
  });

  // Parallax translation (y: -50 -> 0)
  const y = useTransform(scrollYProgress, [0, 1], reduce ? [0, 0] : [-50, 0]);

  // Opacity fade in (0 -> 1 over 0 to 0.7 progress)
  const opacity = useTransform(scrollYProgress, [0, 0.7], [0, 1]);

  // Optional clip path wipe (inset(0 100% 0 0) -> inset(0 0% 0 0))
  const clipPath = useTransform(
    scrollYProgress,
    [0, 0.7],
    ["inset(0 100% 0 0)", "inset(0 0% 0 0)"]
  );

  return (
    <motion.section
      ref={sectionRef}
      style={{
        y,
        opacity,
        ...(clipReveal ? { clipPath } : {}),
      }}
      className={className}
    >
      {children}
    </motion.section>
  );
}
