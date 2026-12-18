// Walking at human eye level: WASD / arrows + mouse (pointer lock); touch: left joystick + drag to turn.
import * as THREE from 'three';

export class WalkControls {
  constructor(camera, dom, heightAt, { eyeHeight = 1.7, bounds = 700, joyBase, joyKnob } = {}) {
    this.camera = camera;
    this.dom = dom;
    this.heightAt = heightAt;
    this.eyeHeight = eyeHeight;
    this.bounds = bounds;
    this.pos = new THREE.Vector3(0, 0, 0);
    this.yaw = 0;
    this.pitch = 0;
    this.enabled = true;
    this.keys = new Set();
    this.joy = { id: null, ox: 0, oy: 0, x: 0, y: 0 };
    this.look = { id: null, x: 0, y: 0 };
    this.joyBase = joyBase;
    this.joyKnob = joyKnob;
    this.bob = 0;
    this.walkSpeed = 4.2;
    this.runSpeed = 10;

    this._onKey = (e) => {
      if (e.target && e.target.tagName === 'INPUT') return;
      const k = e.code;
      if (e.type === 'keydown') this.keys.add(k); else this.keys.delete(k);
      if (this.enabled && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(k)) e.preventDefault();
    };
    window.addEventListener('keydown', this._onKey);
    window.addEventListener('keyup', this._onKey);
    window.addEventListener('blur', () => this.keys.clear());

    document.addEventListener('mousemove', (e) => {
      if (!this.enabled || document.pointerLockElement !== this.dom) return;
      this.rotate(e.movementX * 0.0022, e.movementY * 0.0022);
    });

    dom.style.touchAction = 'none';
    dom.addEventListener('pointerdown', (e) => this._down(e));
    window.addEventListener('pointermove', (e) => this._move(e));
    window.addEventListener('pointerup', (e) => this._up(e));
    window.addEventListener('pointercancel', (e) => this._up(e));
  }

  get isLocked() { return document.pointerLockElement === this.dom; }

  lock() {
    if (this.dom.requestPointerLock) {
      try { const p = this.dom.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch { /* for example inside an iframe */ }
    }
  }
  unlock() { if (this.isLocked) document.exitPointerLock(); }

  rotate(dx, dy) {
    this.yaw -= dx;
    this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch - dy));
  }

  _down(e) {
    if (!this.enabled) return;
    if (e.pointerType === 'mouse') {
      if (!this.isLocked && e.button === 0) this.lock();
      return;
    }
    // Touch / pen
    const leftZone = e.clientX < window.innerWidth * 0.45 && e.clientY > window.innerHeight * 0.35;
    if (leftZone && this.joy.id === null) {
      this.joy = { id: e.pointerId, ox: e.clientX, oy: e.clientY, x: 0, y: 0 };
      if (this.joyBase) {
        this.joyBase.style.display = 'block';
        this.joyBase.style.left = `${e.clientX}px`;
        this.joyBase.style.top = `${e.clientY}px`;
        this.joyKnob.style.transform = 'translate(-50%, -50%)';
      }
    } else if (this.look.id === null) {
      this.look = { id: e.pointerId, x: e.clientX, y: e.clientY };
    }
  }

  _move(e) {
    if (e.pointerId === this.joy.id) {
      const R = 55;
      let dx = e.clientX - this.joy.ox, dy = e.clientY - this.joy.oy;
      const len = Math.hypot(dx, dy);
      if (len > R) { dx *= R / len; dy *= R / len; }
      this.joy.x = dx / R; this.joy.y = dy / R;
      if (this.joyKnob) this.joyKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    } else if (e.pointerId === this.look.id) {
      this.rotate((e.clientX - this.look.x) * 0.005, (e.clientY - this.look.y) * 0.005);
      this.look.x = e.clientX; this.look.y = e.clientY;
    }
  }

  _up(e) {
    if (e.pointerId === this.joy.id) {
      this.joy = { id: null, ox: 0, oy: 0, x: 0, y: 0 };
      if (this.joyBase) this.joyBase.style.display = 'none';
    }
    if (e.pointerId === this.look.id) this.look = { id: null, x: 0, y: 0 };
  }

  placeAt(x, z, yaw = this.yaw) {
    this.pos.set(x, this.heightAt(x, z) + this.eyeHeight, z);
    this.yaw = yaw;
    this.pitch = 0;
    this.apply();
  }

  update(dt) {
    if (!this.enabled) return;
    const k = this.keys;
    let f = 0, s = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) f += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) f -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) s += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) s -= 1;
    f -= this.joy.y; s += this.joy.x;
    const mag = Math.hypot(f, s);
    if (mag > 1) { f /= mag; s /= mag; }

    const speed = (k.has('ShiftLeft') || k.has('ShiftRight') ? this.runSpeed : this.walkSpeed);
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    // forward = (-sin, 0, -cos), right = (cos, 0, -sin)
    this.pos.x += (-sin * f + cos * s) * speed * dt;
    this.pos.z += (-cos * f - sin * s) * speed * dt;
    const b = this.bounds;
    this.pos.x = Math.max(-b, Math.min(b, this.pos.x));
    this.pos.z = Math.max(-b, Math.min(b, this.pos.z));

    const moving = Math.min(1, Math.hypot(f, s));
    this.bob += dt * speed * 1.9 * moving;
    const ground = this.heightAt(this.pos.x, this.pos.z) + this.eyeHeight;
    this.pos.y += (ground - this.pos.y) * Math.min(1, dt * 10);
    this.apply(Math.sin(this.bob) * 0.035 * moving);
  }

  apply(bobY = 0) {
    this.camera.position.set(this.pos.x, this.pos.y + bobY, this.pos.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }
}
