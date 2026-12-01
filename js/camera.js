export class CameraController {
  constructor(video) { this.video = video; this.stream = null; }
  async start() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Este navegador no permite cámara. Abre el laboratorio por HTTPS o localhost.');
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 540 } } });
    this.video.srcObject = this.stream;
    await this.video.play();
    return this.video;
  }
  stop() {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.video.pause(); this.video.srcObject = null;
  }
  get active() { return this.stream?.getVideoTracks().some((track) => track.readyState === 'live') || false; }
}
