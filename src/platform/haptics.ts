import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { native } from "./storage";

export function answerHaptic(correct: boolean) {
  if (native)
    void Haptics.impact({
      style: correct ? ImpactStyle.Light : ImpactStyle.Heavy,
    }).catch(() => {});
}
