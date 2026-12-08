import { EventBus, audioEventBus } from '../EventBus';
import { logger } from '../../utils/logger';

export class StoryAudioManager {
  private static instance: StoryAudioManager | null = null;
  private audio: HTMLAudioElement;
  private ctx: AudioContext | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private gainNode: GainNode | null = null;
  private eventBus: EventBus;
  private fadeInterval: any = null;
  private pauseTimeout: any = null;
  // Incremented on every play()/fadeOut() so an in-flight fade's delayed
  // pause() can never kill a track that has already started playing again.
  private fadeGeneration = 0;
  // Incremented on every play()/stopImmediate() so an async play() awaiting
  // AudioContext.resume() can never start audio for a superseded Story.
  private playGeneration = 0;
  private activeStoryId: string | null = null;
  private currentTrackUrl: string | null = null;
  private isInitialized = false;
  private isMuted = false;
  private originalVolume = 1.0;

  constructor(audioContext: AudioContext | null, eventBus: EventBus) {
    this.audio = new Audio();
    this.audio.crossOrigin = 'anonymous';
    this.audio.loop = true;
    this.eventBus = eventBus;
    if (audioContext) {
      this.ctx = audioContext;
    }

    // Subscribe to EventBus notifications
    this.eventBus.on('duck_story', (duckFactor: number) => {
      this.duck(duckFactor);
    });

    this.eventBus.on('unduck_story', (restoreDurationMs: number) => {
      this.unduck(restoreDurationMs);
    });

    this.eventBus.on('audio_suspend', () => {
      this.pause();
    });
  }

  public static getInstance(audioContext?: AudioContext, eventBus?: EventBus): StoryAudioManager {
    if (!StoryAudioManager.instance) {
      StoryAudioManager.instance = new StoryAudioManager(audioContext || null, eventBus || audioEventBus);
    }
    return StoryAudioManager.instance;
  }

  private initWebAudio() {
    if (this.isInitialized) return;
    if (!this.ctx) {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) return;
      this.ctx = new AudioContextClass();
    }

    try {
      this.source = this.ctx.createMediaElementSource(this.audio);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 64;
      
      this.gainNode = this.ctx.createGain();
      
      this.source.connect(this.analyser);
      this.analyser.connect(this.gainNode);
      this.gainNode.connect(this.ctx.destination);
      
      this.isInitialized = true;
      logger.log('[StoryAudioManager] Web Audio API context successfully initialized.');
    } catch (e) {
      logger.error('[StoryAudioManager] Web Audio API failed to initialize:', e);
    }
  }

  public preload(url: string) {
    if (!url) return;
    try {
      const tempAudio = new Audio();
      tempAudio.src = url;
      tempAudio.preload = 'auto';
      tempAudio.load();
    } catch (err) {
      logger.warn('[StoryAudioManager] Preload failed:', err);
    }
  }

  public async play(url: string, startOffset: number = 0, _duration: number = 15, storyId?: string) {
    if (!url) return;

    // Claim playback ownership synchronously before any await so an older
    // Story's pending play() cannot hijack the active session.
    const myPlayGen = ++this.playGeneration;
    this.activeStoryId = storyId ?? null;

    // Cancel any fade-out still pending from a previous pause()/stop():
    // otherwise its delayed audio.pause() lands ~400ms after this track
    // starts and the music silently dies while the story keeps playing.
    this.fadeGeneration++;
    this.cancelPendingFades();

    this.initWebAudio();

    // Autoplay policy can leave a fresh/long-idle context 'suspended'. A
    // MediaElementSource routed through a suspended context outputs pure
    // silence even though audio.play() resolves, so the story music would
    // "play" but be inaudible. Always resume before starting the track.
    if (this.ctx && this.ctx.state !== 'running') {
      try {
        await this.ctx.resume();
      } catch (_) {
        // Some browsers need a gesture; fall back to element output below.
      }
    }

    // Abort if superseded by stopImmediate() or a newer Story while awaiting.
    if (myPlayGen !== this.playGeneration) return;

    const graphLive = !!this.ctx && this.ctx.state === 'running' && !!this.source && !!this.gainNode;

    if (this.currentTrackUrl !== url) {
      this.audio.src = url;
      this.currentTrackUrl = url;
      this.audio.load();
    }

    this.audio.currentTime = startOffset;
    this.audio.muted = this.isMuted;

    if (graphLive) {
      const targetVol = this.isMuted ? 0 : this.originalVolume;
      this.gainNode!.gain.setValueAtTime(0, this.ctx!.currentTime);
      this.audio.play().catch(e => logger.warn('[StoryAudioManager] Play request failed/blocked:', e));
      this.gainNode!.gain.linearRampToValueAtTime(targetVol, this.ctx!.currentTime + 0.4);
    } else {
      // Context never reached 'running' (autoplay policy / no gesture yet).
      // The element is NOT connected to the speakers in that case, so keep it
      // muted inside the graph and play it directly instead of going silent.
      this.audio.muted = this.isMuted;
      this.audio.volume = this.isMuted ? 0 : this.originalVolume;
      this.audio.play().catch(e => logger.warn('[StoryAudioManager] Play request failed/blocked:', e));
    }
  }

  public setMuted(muted: boolean) {
    this.isMuted = muted;
    this.audio.muted = muted;
    if (this.gainNode && this.ctx) {
      try {
        this.gainNode.gain.setValueAtTime(muted ? 0 : this.originalVolume, this.ctx.currentTime);
      } catch (_) {
        this.audio.volume = muted ? 0 : this.originalVolume;
      }
    } else {
      this.audio.volume = muted ? 0 : this.originalVolume;
    }
  }

  public getActiveStoryId(): string | null {
    return this.activeStoryId;
  }

  /**
   * Immediately halts all Story audio with zero fade-out delay and invalidates
   * any in-flight async play() calls. Used on Story switch, viewer close, and
   * app backgrounding to guarantee zero audio overlap.
   */
  public stopImmediate() {
    this.playGeneration++;
    this.fadeGeneration++;
    this.cancelPendingFades();
    this.audio.pause();
    this.audio.currentTime = 0;
    this.audio.removeAttribute('src');
    this.audio.load();
    this.currentTrackUrl = null;
    this.activeStoryId = null;
  }

  public pause() {
    this.fadeOut(400, () => {
      this.audio.pause();
    });
  }

  public setGain(value: number, durationMs: number = 0) {
    this.initWebAudio();
    if (this.gainNode && this.ctx) {
      const time = this.ctx.currentTime;
      try {
        this.gainNode.gain.setValueAtTime(this.gainNode.gain.value, time);
        this.gainNode.gain.linearRampToValueAtTime(value, time + durationMs / 1000);
      } catch (err) {
        this.audio.volume = value;
      }
    } else {
      this.audio.volume = value;
    }
  }

  /**
   * Ducks the story audio to a percentage of its original volume.
   */
  public duck(duckFactor: number): void {
    const targetVolume = this.originalVolume * duckFactor;
    this.setGain(targetVolume, 150);
  }

  /**
   * Restores the story audio to its original volume.
   */
  public unduck(restoreDurationMs: number): void {
    this.setGain(this.originalVolume, restoreDurationMs);
  }

  public stop() {
    this.fadeOut(400, () => {
      this.audio.pause();
      this.audio.currentTime = 0;
      this.currentTrackUrl = null;
    });
  }

  private cancelPendingFades() {
    if (this.fadeInterval) {
      clearInterval(this.fadeInterval);
      this.fadeInterval = null;
    }
    if (this.pauseTimeout) {
      clearTimeout(this.pauseTimeout);
      this.pauseTimeout = null;
    }
  }

  public fadeOut(durationMs: number = 400, callback?: () => void) {
    this.cancelPendingFades();
    const generation = ++this.fadeGeneration;

    if (this.gainNode && this.ctx && !this.audio.paused) {
      const time = this.ctx.currentTime;
      try {
        this.gainNode.gain.setValueAtTime(this.gainNode.gain.value, time);
        this.gainNode.gain.linearRampToValueAtTime(0, time + durationMs / 1000);
      } catch (err) {
        this.audio.volume = 0;
      }

      this.pauseTimeout = setTimeout(() => {
        this.pauseTimeout = null;
        if (generation !== this.fadeGeneration) return; // superseded by play()
        if (callback) callback();
      }, durationMs);
    } else {
      let vol = this.audio.volume;
      if (vol === 0 || this.audio.paused) {
        if (callback) callback();
        return;
      }
      const step = vol / (durationMs / 30);
      this.fadeInterval = setInterval(() => {
        if (generation !== this.fadeGeneration) {
          clearInterval(this.fadeInterval);
          this.fadeInterval = null;
          return;
        }
        vol = Math.max(0, vol - step);
        this.audio.volume = vol;
        if (vol === 0) {
          clearInterval(this.fadeInterval);
          this.fadeInterval = null;
          this.audio.pause();
          this.audio.volume = this.originalVolume;
          if (callback) callback();
        }
      }, 30);
    }
  }

  public getByteFrequencyData(): Uint8Array {
    if (!this.analyser) {
      return new Uint8Array(0);
    }
    const bufferLength = this.analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    this.analyser.getByteFrequencyData(dataArray);
    return dataArray;
  }

  public dispose() {
    this.fadeGeneration++;
    this.cancelPendingFades();
    this.audio.pause();
    this.audio.src = '';
    this.currentTrackUrl = null;
    if (this.ctx) {
      // Don't close context if shared
      this.ctx = null;
    }
    this.source = null;
    this.analyser = null;
    this.gainNode = null;
    this.isInitialized = false;
  }
}
export default StoryAudioManager;
