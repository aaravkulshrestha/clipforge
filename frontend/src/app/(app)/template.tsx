"use client";

import { motion } from "framer-motion";
import { EASE } from "@/components/motion";

/** Re-mounts on every in-app navigation → smooth page enter transition. */
export default function Template({ children }: { children: React.ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, y: 14, filter: "blur(8px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} transition={{ duration: 0.5, ease: EASE }}>
      {children}
    </motion.div>
  );
}
