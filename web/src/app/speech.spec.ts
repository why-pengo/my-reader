import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { vi } from 'vitest';

import { BLOCK_GAP_MS, SENTENCE_GAP_MS, SpeechService, SpeechStatus } from './speech';

const SPEECH_POST = { method: 'POST' as const, url: '/api/speech' };
const SPEECH_STATUS = { method: 'GET' as const, url: '/api/speech/status' };

// The browser Audio is replaced for every test: FakeAudio records its src, spies on
// play/pause and captures the 'ended' listener the service registers, so a test ends a
// sentence by calling the captured handler.
class FakeAudio {
  static instances: FakeAudio[] = [];

  src: string;
  play = vi.fn(() => Promise.resolve());
  pause = vi.fn();
  ended: ((this: FakeAudio, event: Event) => void) | null = null;

  constructor(src: string) {
    this.src = src;
    FakeAudio.instances.push(this);
  }

  addEventListener(type: string, handler: (this: FakeAudio, event: Event) => void): void {
    if (type === 'ended') {
      this.ended = handler;
    }
  }
}

describe('SpeechService', () => {
  let service: SpeechService;
  let controller: HttpTestingController;
  const objectUrls: string[] = [];
  const savedCreate = URL.createObjectURL;
  const savedRevoke = URL.revokeObjectURL;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    FakeAudio.instances = [];
    objectUrls.length = 0;
    // jsdom lacks both object-URL methods: assign them for the test, restore after.
    URL.createObjectURL = vi.fn(() => {
      const url = `blob:mock/${objectUrls.length + 1}`;
      objectUrls.push(url);
      return url;
    }) as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn() as unknown as typeof URL.revokeObjectURL;
    vi.stubGlobal('Audio', FakeAudio);
    service = TestBed.inject(SpeechService);
    controller = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    vi.useRealTimers();
    URL.createObjectURL = savedCreate;
    URL.revokeObjectURL = savedRevoke;
    vi.unstubAllGlobals();
  });

  it('play() posts the sentence text to /api/speech as a blob and plays the audio it receives', () => {
    service.play([{ block: 0, text: 'First one.' }]);

    const request = controller.expectOne(SPEECH_POST);
    expect(request.request.body).toEqual({ text: 'First one.' });
    expect(request.request.responseType).toBe('blob');
    request.flush(new Blob(['first']));

    const audio = FakeAudio.instances[0];
    expect(audio).toBeDefined();
    expect(audio.src).toBe(objectUrls[0]);
    expect(audio.play).toHaveBeenCalledTimes(1);
    expect(service.playing()).toBe(true);
    expect(service.spoken()).toEqual({ block: 0, text: 'First one.' });
    controller.verify();
  });

  it('requests the next sentence once the first one is playing', () => {
    service.play([{ block: 0, text: 'First one.' }, { block: 0, text: 'Second one.' }]);

    const first = controller.expectOne(SPEECH_POST);
    expect(first.request.body).toEqual({ text: 'First one.' });
    first.flush(new Blob(['first']));

    // 'First one.' plays, and only then is the next sentence requested.
    expect(FakeAudio.instances[0].play).toHaveBeenCalledTimes(1);
    const second = controller.expectOne(SPEECH_POST);
    expect(second.request.body).toEqual({ text: 'Second one.' });
    // The prefetched sentence has no audio of its own yet.
    expect(FakeAudio.instances).toHaveLength(1);

    second.flush(new Blob(['second']));
    controller.verify();
  });

  it('advances to the next sentence with the prefetched audio and no extra request when it ends', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    service.play([{ block: 0, text: 'First one.' }, { block: 0, text: 'Second one.' }]);

    const first = controller.expectOne(SPEECH_POST);
    first.flush(new Blob(['first']));
    const second = controller.expectOne(SPEECH_POST);
    expect(second.request.body).toEqual({ text: 'Second one.' });
    second.flush(new Blob(['second']));
    expect(FakeAudio.instances).toHaveLength(1);

    const audio = FakeAudio.instances[0];
    audio.ended?.call(audio, new Event('ended'));
    // The prefetched sentence starts once the gap between two sentences has passed.
    vi.advanceTimersByTime(SENTENCE_GAP_MS);

    // The ended sentence is replaced by the prefetched one; nothing is requested anew.
    expect(service.spoken()).toEqual({ block: 0, text: 'Second one.' });
    expect(service.playing()).toBe(true);
    expect(FakeAudio.instances).toHaveLength(2);
    expect(FakeAudio.instances[1].src).toBe(objectUrls[1]);
    expect(FakeAudio.instances[1].play).toHaveBeenCalledTimes(1);
    controller.expectNone(SPEECH_POST);
    controller.verify();
  });

  it('pause() pauses the audio and keeps the position', () => {
    service.play([{ block: 0, text: 'First one.' }, { block: 0, text: 'Second one.' }]);

    const first = controller.expectOne(SPEECH_POST);
    expect(first.request.body).toEqual({ text: 'First one.' });
    first.flush(new Blob(['first']));
    const audio = FakeAudio.instances[0];

    service.pause();

    expect(audio.pause).toHaveBeenCalledTimes(1);
    expect(service.playing()).toBe(false);
    expect(service.spoken()).toEqual({ block: 0, text: 'First one.' });

    // The pause keeps the prefetched next sentence rather than dropping it.
    const second = controller.expectOne(SPEECH_POST);
    expect(second.request.body).toEqual({ text: 'Second one.' });
    second.flush(new Blob(['second']));
    expect(FakeAudio.instances).toHaveLength(1);
    controller.verify();
  });

  it('resume() plays the same audio again without a new request', () => {
    service.play([{ block: 0, text: 'First one.' }, { block: 0, text: 'Second one.' }]);

    const first = controller.expectOne(SPEECH_POST);
    first.flush(new Blob(['first']));
    const second = controller.expectOne(SPEECH_POST);
    second.flush(new Blob(['second']));
    const audio = FakeAudio.instances[0];

    service.pause();
    service.resume();

    // The same element plays again; nothing is requested anew.
    expect(audio.play).toHaveBeenCalledTimes(2);
    expect(service.playing()).toBe(true);
    expect(service.spoken()).toEqual({ block: 0, text: 'First one.' });
    controller.expectNone(SPEECH_POST);
    controller.verify();
  });

  it('pause() while a sentence is still loading holds it until resume()', () => {
    service.play([{ block: 0, text: 'First one.' }]);
    const first = controller.expectOne(SPEECH_POST);

    service.pause();
    first.flush(new Blob(['first']));

    const audio = FakeAudio.instances[0];
    expect(audio.play).not.toHaveBeenCalled();
    expect(service.playing()).toBe(false);

    service.resume();

    expect(audio.play).toHaveBeenCalledTimes(1);
    expect(service.playing()).toBe(true);
    controller.verify();
  });

  it('pause() between sentences holds the next one and resume() does not replay the last', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    service.play([{ block: 0, text: 'First one.' }, { block: 0, text: 'Second one.' }]);
    controller.expectOne(SPEECH_POST).flush(new Blob(['first']));
    const firstAudio = FakeAudio.instances[0];
    const second = controller.expectOne(SPEECH_POST);

    // The first sentence ends before the second has arrived; the reader pauses in the gap.
    firstAudio.ended?.call(firstAudio, new Event('ended'));
    service.pause();
    second.flush(new Blob(['second']));

    // Paused in the gap: the next sentence's audio is held back, nothing starts.
    expect(FakeAudio.instances).toHaveLength(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(firstAudio.src);

    service.resume();

    // resume() starts the prefetched sentence once, and does not replay the ended one.
    expect(FakeAudio.instances).toHaveLength(2);
    expect(FakeAudio.instances[1].play).toHaveBeenCalledTimes(1);
    expect(firstAudio.play).toHaveBeenCalledTimes(1);
    expect(service.spoken()).toEqual({ block: 0, text: 'Second one.' });
    controller.verify();
  });

  it('stop() pauses the audio, revokes its object URL and clears the spoken sentence and playing state', () => {
    service.play([{ block: 0, text: 'First one.' }]);

    const first = controller.expectOne(SPEECH_POST);
    first.flush(new Blob(['first']));
    const audio = FakeAudio.instances[0];

    service.stop();

    expect(audio.pause).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(audio.src);
    expect(service.spoken()).toBeNull();
    expect(service.playing()).toBe(false);
    controller.verify();
  });

  it('stops the player when the last sentence of the queue ends', () => {
    service.play([{ block: 0, text: 'First one.' }]);

    const first = controller.expectOne(SPEECH_POST);
    first.flush(new Blob(['first']));
    const audio = FakeAudio.instances[0];

    audio.ended?.call(audio, new Event('ended'));

    expect(audio.pause).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(audio.src);
    expect(service.spoken()).toBeNull();
    expect(service.playing()).toBe(false);
    controller.verify();
  });

  it('stops the player when the speech request fails', () => {
    service.play([{ block: 0, text: 'First one.' }]);

    // A failed request is delivered as an error response; the Blob body passes the
    // testing backend's blob conversion untouched.
    const request = controller.expectOne(SPEECH_POST);
    request.flush(new Blob(['error']), { status: 500, statusText: 'Server Error' });

    expect(service.spoken()).toBeNull();
    expect(service.playing()).toBe(false);
    expect(FakeAudio.instances).toHaveLength(0);
    controller.verify();
  });

  it('when a sentence ends, the next sentence in the same block starts after SENTENCE_GAP_MS and not before', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    service.play([{ block: 0, text: 'First one.' }, { block: 0, text: 'Second one.' }]);
    controller.expectOne(SPEECH_POST).flush(new Blob(['first']));
    controller.expectOne(SPEECH_POST).flush(new Blob(['second']));
    const audio = FakeAudio.instances[0];

    audio.ended?.call(audio, new Event('ended'));

    // Nothing may start before the sentence gap has fully passed.
    vi.advanceTimersByTime(SENTENCE_GAP_MS - 1);
    expect(FakeAudio.instances).toHaveLength(1);
    expect(service.spoken()).toEqual({ block: 0, text: 'First one.' });

    vi.advanceTimersByTime(1);
    expect(FakeAudio.instances).toHaveLength(2);
    expect(FakeAudio.instances[1].play).toHaveBeenCalledTimes(1);
    expect(service.spoken()).toEqual({ block: 0, text: 'Second one.' });
    controller.verify();
  });

  it('when a sentence ends and the next sentence is in another block, it starts after BLOCK_GAP_MS and not before', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    service.play([{ block: 0, text: 'First one.' }, { block: 1, text: 'Second one.' }]);
    controller.expectOne(SPEECH_POST).flush(new Blob(['first']));
    controller.expectOne(SPEECH_POST).flush(new Blob(['second']));
    const audio = FakeAudio.instances[0];

    audio.ended?.call(audio, new Event('ended'));

    // A new block waits the longer gap: still nothing at SENTENCE_GAP_MS.
    vi.advanceTimersByTime(SENTENCE_GAP_MS);
    expect(FakeAudio.instances).toHaveLength(1);
    expect(service.spoken()).toEqual({ block: 0, text: 'First one.' });

    vi.advanceTimersByTime(BLOCK_GAP_MS - SENTENCE_GAP_MS - 1);
    expect(FakeAudio.instances).toHaveLength(1);

    vi.advanceTimersByTime(1);
    expect(FakeAudio.instances).toHaveLength(2);
    expect(FakeAudio.instances[1].play).toHaveBeenCalledTimes(1);
    expect(service.spoken()).toEqual({ block: 1, text: 'Second one.' });
    controller.verify();
  });

  it('pressing pause during the wait keeps the next sentence from starting, and resume starts it', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    service.play([{ block: 0, text: 'First one.' }, { block: 0, text: 'Second one.' }]);
    controller.expectOne(SPEECH_POST).flush(new Blob(['first']));
    controller.expectOne(SPEECH_POST).flush(new Blob(['second']));
    const audio = FakeAudio.instances[0];

    audio.ended?.call(audio, new Event('ended'));
    vi.advanceTimersByTime(SENTENCE_GAP_MS / 2);
    service.pause();

    // Long after the gap would have expired, the paused player has still not started it.
    vi.advanceTimersByTime(SENTENCE_GAP_MS * 4);
    expect(FakeAudio.instances).toHaveLength(1);
    expect(service.spoken()).toEqual({ block: 0, text: 'First one.' });
    expect(service.playing()).toBe(false);

    service.resume();

    expect(FakeAudio.instances).toHaveLength(2);
    expect(FakeAudio.instances[1].play).toHaveBeenCalledTimes(1);
    expect(service.spoken()).toEqual({ block: 0, text: 'Second one.' });
    expect(service.playing()).toBe(true);
    controller.verify();
  });

  it('stop during the wait, as when leaving the reader, means no sentence starts afterwards', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    service.play([{ block: 0, text: 'First one.' }, { block: 1, text: 'Second one.' }]);
    controller.expectOne(SPEECH_POST).flush(new Blob(['first']));
    controller.expectOne(SPEECH_POST).flush(new Blob(['second']));
    const audio = FakeAudio.instances[0];

    audio.ended?.call(audio, new Event('ended'));
    vi.advanceTimersByTime(BLOCK_GAP_MS / 2);
    service.stop();

    vi.advanceTimersByTime(BLOCK_GAP_MS * 4);
    expect(FakeAudio.instances).toHaveLength(1);
    expect(service.spoken()).toBeNull();
    expect(service.playing()).toBe(false);
    controller.verify();
  });

  it('when the last sentence of the queue ends, the player stops at once, with no wait', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    service.play([{ block: 0, text: 'Only one.' }]);
    controller.expectOne(SPEECH_POST).flush(new Blob(['only']));
    const audio = FakeAudio.instances[0];

    audio.ended?.call(audio, new Event('ended'));

    // Idle before any timer could fire, and no timer is left waiting.
    expect(audio.pause).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(audio.src);
    expect(service.spoken()).toBeNull();
    expect(service.playing()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    controller.verify();
  });

  it('status() gets the speech status endpoint', () => {
    let status: SpeechStatus | undefined;
    service.status().subscribe((result: SpeechStatus) => {
      status = result;
    });

    const request = controller.expectOne(SPEECH_STATUS);
    expect(request.request.method).toBe('GET');
    request.flush({ available: true, voice: 'af_sky' });

    expect(status).toEqual({ available: true, voice: 'af_sky' });
    controller.verify();
  });
});
