import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { native } from "./storage";

let enabled = true;
export function setHaptics(value: boolean) {
  enabled = value;
}

export function answerHaptic(correct: boolean) {
  if (native && enabled)
    void Haptics.impact({
      style: correct ? ImpactStyle.Light : ImpactStyle.Heavy,
    }).catch(() => {});
}
