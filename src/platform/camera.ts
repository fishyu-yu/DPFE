import { Capacitor } from "@capacitor/core";
import { Camera, MediaTypeSelection } from "@capacitor/camera";
import { native } from "./storage";

function webPhoto(camera: boolean) {
  return new Promise<File | undefined>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/jpeg,image/png";
    if (camera) input.capture = "environment";
    input.onchange = () => resolve(input.files?.[0]);
    input.oncancel = () => resolve(undefined);
    input.click();
  });
}

export async function pickPhoto(camera: boolean) {
  if (!native) return webPhoto(camera);
  if (
    camera &&
    (await Camera.requestPermissions({ permissions: ["camera"] })).camera !==
      "granted"
  )
    throw Error("无法使用相机，请在系统设置中允许相机权限，或从相册选择");
  if (!camera && Capacitor.getPlatform() === "ios") {
    const { photos } = await Camera.requestPermissions({
      permissions: ["photos"],
    });
    if (photos !== "granted" && photos !== "limited")
      throw Error(
        "未获得相册访问权限，请在系统设置中允许访问所选照片，或使用文件选择器",
      );
  }
  const options = {
    quality: 82,
    targetWidth: 1800,
    targetHeight: 1800,
    correctOrientation: true,
    includeMetadata: false,
  };
  try {
    const photo = camera
      ? await Camera.takePhoto({ ...options, saveToGallery: false })
      : (
          await Camera.chooseFromGallery({
            ...options,
            mediaType: MediaTypeSelection.Photo,
            allowMultipleSelection: false,
          })
        ).results[0];
    if (!photo?.webPath) return;
    const image = new Image();
    image.src = photo.webPath;
    await image.decode();
    const scale = Math.min(
      1,
      1800 / Math.max(image.naturalWidth, image.naturalHeight),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.84),
    );
    if (!blob) throw Error();
    return new File([blob], "拍照题目.jpg", { type: "image/jpeg" });
  } catch (e) {
    if (/cancel/i.test(String(e))) return;
    throw Error("未能读取照片，请检查权限或改用 JPG / PNG 文件");
  }
}
