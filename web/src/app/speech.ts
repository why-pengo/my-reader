import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable } from 'rxjs';

/** Silence after a sentence before the next one in the same block starts, in ms. */
export const SENTENCE_GAP_MS = 300;
/** Silence after a sentence before the next one in another block starts, in ms. */
export const BLOCK_GAP_MS = 600;

export interface SpeechStatus {
  available: boolean;
  voice: string | null;
}

/** One sentence to read, and the block it came from. */
export interface Spoken {
  block: number;
  text: string;
}

@Injectable({ providedIn: 'root' })
export class SpeechService {
  /** True from the moment a sentence starts until pause or stop. */
  readonly playing = signal(false);
  /** The sentence that most recently started; null when idle or stopped. */
  readonly spoken = signal<Spoken | null>(null);

  private readonly http = inject(HttpClient);

  private queue: Spoken[] = [];
  private position = 0;
  private audio: HTMLAudioElement | null = null;
  private url: string | null = null;
  /** The blob fetched ahead of time for the next sentence, if any. */
  private prefetched: { position: number; blob: Blob } | null = null;
  /** The queue position whose audio request is in flight, if any. */
  private inFlight: number | null = null;
  /** Set by pause(), cleared by resume(): audio that arrives meanwhile waits. */
  private paused = false;
  /** Bumped by play() and stop() so late responses of an earlier run are ignored. */
  private session = 0;
  /** The pending wait between two sentences, if any. */
  private gap: number | null = null;
  /** Set when pause() interrupted a wait, so resume() starts the next sentence at once. */
  private startOnResume = false;

  /** GET /api/speech/status */
  status(): Observable<SpeechStatus> {
    return this.http.get<SpeechStatus>('/api/speech/status');
  }

  /** Play `queue` from `position` (default 0). */
  play(queue: Spoken[], position = 0): void {
    this.stop();
    this.queue = queue;
    this.position = position;
    this.startItem();
  }

  /** Pause the current sentence: keep the position and the prefetched audio. */
  pause(): void {
    if (this.audio !== null) {
      this.audio.pause();
    }
    if (this.gap !== null) {
      clearTimeout(this.gap);
      this.gap = null;
      this.startOnResume = true;
    }
    this.paused = true;
    this.playing.set(false);
  }

  /** Continue the paused sentence; do not request it again. */
  resume(): void {
    if (this.queue.length === 0) {
      return;
    }
    this.paused = false;
    if (this.startOnResume) {
      this.startOnResume = false;
      this.position += 1;
      this.startItem();
      return;
    }
    if (this.audio !== null) {
      void this.audio.play();
    }
    this.playing.set(true);
  }

  /** Pause, release the audio, forget the queue, the position and the prefetched audio. */
  stop(): void {
    this.session++;
    if (this.gap !== null) {
      clearTimeout(this.gap);
      this.gap = null;
    }
    this.startOnResume = false;
    if (this.audio !== null) {
      this.audio.pause();
      this.audio = null;
    }
    if (this.url !== null) {
      URL.revokeObjectURL(this.url);
      this.url = null;
    }
    this.queue = [];
    this.position = 0;
    this.prefetched = null;
    this.inFlight = null;
    this.paused = false;
    this.spoken.set(null);
    this.playing.set(false);
  }

  private startItem(): void {
    const item = this.queue[this.position];
    if (item === undefined) {
      this.stop();
      return;
    }
    this.spoken.set(item);
    const prefetched = this.prefetched;
    if (prefetched !== null && prefetched.position === this.position) {
      this.prefetched = null;
      this.speak(prefetched.blob);
      return;
    }
    if (this.inFlight === this.position) {
      // The request for this sentence is already in flight; its response starts it.
      return;
    }
    this.request(this.position, item.text);
  }

  private request(position: number, text: string): void {
    const session = this.session;
    this.inFlight = position;
    this.http
      .post<Blob>('/api/speech', { text }, { responseType: 'blob' })
      .subscribe({
        next: (blob) => {
          if (session !== this.session) {
            return;
          }
          if (this.inFlight === position) {
            this.inFlight = null;
          }
          if (position === this.position) {
            this.speak(blob);
          } else if (position === this.position + 1) {
            // Arrived ahead of playback: keep it for when the sentence starts.
            this.prefetched = { position, blob };
          }
        },
        error: () => {
          if (session !== this.session) {
            return;
          }
          this.stop();
        },
      });
  }

  private speak(blob: Blob): void {
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    this.audio = audio;
    this.url = url;
    const session = this.session;
    audio.addEventListener('ended', () => {
      if (session !== this.session) {
        return;
      }
      if (this.position + 1 >= this.queue.length) {
        this.stop();
        return;
      }
      const current = this.queue[this.position];
      const next = this.queue[this.position + 1];
      this.release();
      this.wait(next.block === current.block ? SENTENCE_GAP_MS : BLOCK_GAP_MS);
    });
    if (!this.paused) {
      void audio.play();
      this.playing.set(true);
    }
    this.prefetchNext();
  }

  /** Drop the finished sentence's audio and its object URL. */
  private release(): void {
    this.audio = null;
    if (this.url !== null) {
      URL.revokeObjectURL(this.url);
      this.url = null;
    }
  }

  /** Silence `gap` ms, then start the next sentence. */
  private wait(gap: number): void {
    const session = this.session;
    this.gap = setTimeout(() => {
      this.gap = null;
      if (session !== this.session) {
        return;
      }
      this.position += 1;
      this.startItem();
    }, gap);
  }

  /** Request the next sentence's blob once the current one is playing. */
  private prefetchNext(): void {
    const next = this.position + 1;
    if (next >= this.queue.length) {
      return;
    }
    if (this.prefetched !== null && this.prefetched.position === next) {
      return;
    }
    if (this.inFlight === next) {
      return;
    }
    this.request(next, this.queue[next].text);
  }
}
