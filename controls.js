export const isTouchDevice = () =>
  window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/** Deux sticks multitactiles : pilotage à gauche, lacet/gaz à droite. */
export class TouchControls {
  constructor({ onFire, onPause }) {
    this.root = document.querySelector("#mobileControls");
    this.left = document.querySelector("#moveStick");
    this.right = document.querySelector("#throttleStick");
    this.fireButton = document.querySelector("#fireTouch");
    this.boostButton = document.querySelector("#boostTouch");
    this.strainButton = document.querySelector("#strainTouch");
    this.pitch = 0;
    this.roll = 0;
    this.yaw = 0;
    this.throttle = 0.68;
    this.boost = false;
    this.strain = false;
    this.active = false;
    this.touch = isTouchDevice();
    this.sticks = new Map();
    this.bindStick(this.left, "left");
    this.bindStick(this.right, "right");
    this.bindHold(this.boostButton, "boost");
    this.bindHold(this.strainButton, "strain");
    this.fireButton.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      if (this.active) {
        onFire();
        navigator.vibrate?.(8);
      }
    });
    document.querySelector("#pauseTouch").addEventListener("click", onPause);
    this.setActive(false);
  }

  bindStick(element, name) {
    element.addEventListener("pointerdown", (event) => {
      if (!this.active) return;
      event.preventDefault();
      element.setPointerCapture(event.pointerId);
      this.sticks.set(event.pointerId, { name, element });
      this.moveStick(event, name, element);
    });
    const end = (event) => {
      const stick = this.sticks.get(event.pointerId);
      if (!stick) return;
      this.sticks.delete(event.pointerId);
      element.classList.remove("active");
      if (name === "left") {
        this.pitch = this.roll = 0;
        this.drawKnob(element, 0, 0);
      } else {
        this.yaw = 0;
        this.drawKnob(element, 0, (0.68 - this.throttle) * 42);
      }
    };
    element.addEventListener("pointermove", (event) => {
      if (this.sticks.get(event.pointerId)?.name === name) {
        event.preventDefault();
        this.moveStick(event, name, element);
      }
    });
    element.addEventListener("pointerup", end);
    element.addEventListener("pointercancel", end);
    element.addEventListener("lostpointercapture", end);
  }

  moveStick(event, name, element) {
    const rect = element.getBoundingClientRect();
    const radius = rect.width * 0.34;
    let x = (event.clientX - (rect.left + rect.width / 2)) / radius;
    let y = (event.clientY - (rect.top + rect.height / 2)) / radius;
    const length = Math.hypot(x, y);
    if (length > 1) { x /= length; y /= length; }
    if (name === "left" && length < 0.09) { x = 0; y = 0; }
    if (name === "right" && Math.abs(x) < 0.09) x = 0;
    element.classList.add("active");
    this.drawKnob(element, x * radius, y * radius);
    if (name === "left") {
      this.roll = x;
      this.pitch = -y;
    } else {
      this.yaw = x;
      this.throttle = clamp(0.68 - y * 0.52, 0.12, 1);
    }
  }

  drawKnob(element, x, y) {
    element.querySelector(".stick-knob").style.transform = `translate(${x}px, ${y}px)`;
  }

  bindHold(element, property) {
    const release = () => {
      this[property] = false;
      element.classList.remove("active");
    };
    element.addEventListener("pointerdown", (event) => {
      if (!this.active) return;
      event.preventDefault();
      element.setPointerCapture(event.pointerId);
      this[property] = true;
      element.classList.add("active");
    });
    element.addEventListener("pointerup", release);
    element.addEventListener("pointercancel", release);
    element.addEventListener("lostpointercapture", release);
  }

  setActive(active) {
    this.active = active;
    this.root.hidden = !(active && this.touch);
    document.body.classList.toggle("touch-playing", active && this.touch);
    if (!active) this.reset();
  }

  reset() {
    this.pitch = this.roll = this.yaw = 0;
    this.boost = this.strain = false;
    this.sticks.clear();
    for (const element of [this.left, this.right]) {
      element.classList.remove("active");
      this.drawKnob(element, 0, 0);
    }
    this.boostButton.classList.remove("active");
    this.strainButton.classList.remove("active");
  }
}
