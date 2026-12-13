import { Suspense } from "react";
import { NewProject } from "@/components/new-project";

export default function Page() {
  return (
    <Suspense>
      <NewProject />
    </Suspense>
  );
}
