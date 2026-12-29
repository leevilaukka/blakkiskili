import { describe, expect, test } from "bun:test";
import { hasLight, mainBackCamera, nextCamera } from "../web/src/lib/drinks/camera.ts";

const cam = (deviceId: string, label: string, kind = "videoinput") => ({ deviceId, label, kind });

describe("barcode scanner camera", () => {
  test("Android: the lowest-numbered back camera is the main one", () => {
    const devices = [
      cam("front", "camera2 1, facing front"),
      cam("tele", "camera2 2, facing back"),
      cam("main", "camera2 0, facing back"),
      cam("wide", "camera2 3, facing back"),
      cam("mic", "camera2 0, facing back", "audioinput"),
    ];
    expect(mainBackCamera(devices)).toBe("main");
  });

  test("other platforms and unlabelled devices keep the browser's choice", () => {
    expect(mainBackCamera([cam("a", "Back Camera"), cam("b", "Back Ultra Wide Camera")])).toBeNull();
    expect(mainBackCamera([cam("a", ""), cam("b", "")])).toBeNull();
  });

  test("switching goes round the cameras", () => {
    expect(nextCamera(["a", "b", "c"], "a")).toBe("b");
    expect(nextCamera(["a", "b", "c"], "c")).toBe("a");
    expect(nextCamera(["a", "b"], null)).toBe("a");
    expect(nextCamera(["a"], "a")).toBeNull();
  });
});

test("the light is offered only where the camera says it has one", () => {
  const camera = (torch?: unknown) => ({ getCapabilities: () => ({ width: { max: 1 }, ...(torch === undefined ? {} : { torch }) }) });
  expect(hasLight(camera(true))).toBe(true);
  expect(hasLight(camera([false, true]))).toBe(true);
  for (const none of [camera(false), camera([false]), camera(), {}, undefined]) expect(hasLight(none)).toBe(false);
});
