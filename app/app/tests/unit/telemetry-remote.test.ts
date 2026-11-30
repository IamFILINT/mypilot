import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('../../src/main/consent', () => ({
  isTelemetryConsented: () => true,
}));

vi.mock('../../src/main/installId', () => ({
  getInstallId: () => 'test-install-id',
}));

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tel-remote-test-'));
}

describe('PostHog remote telemetry payloads', () => {
  const TEST_KEY = 'phc_mypilot_test_key';
  let tmpDir: string;
  let fetchMock: ReturnType<typeof vi.fn>;
  let previousKey: string | undefined;

  beforeEach(() => {
    previousKey = process.env.POSTHOG_API_KEY;
    process.env.POSTHOG_API_KEY = TEST_KEY;
    tmpDir = makeTempDir();
    fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (previousKey === undefined) {
      delete process.env.POSTHOG_API_KEY;
    } else {
      process.env.POSTHOG_API_KEY = previousKey;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('includes distinct_id on metric events', async () => {
    const { TelemetryEmitter } = await import('../../src/main/telemetry');
    const tel = new TelemetryEmitter({ userDataPath: tmpDir, mode: 'remote' });

    tel.increment('daemon_crash_count', 1, { source: 'unit-test' });

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, init] = fetchMock.mock.calls[0]!;
    const body = JSON.parse(String((init as RequestInit).body));
    expect(body).toMatchObject({
      api_key: TEST_KEY,
      event: 'metric.daemon_crash_count',
      distinct_id: 'test-install-id',
    });
    expect(body.properties).toMatchObject({
      kind: 'counter',
      value: 1,
      source: 'unit-test',
    });
  });

  it('includes distinct_id on product capture events', async () => {
    const { captureEvent } = await import('../../src/main/telemetry');

    captureEvent('unit_test_event', { source: 'unit-test' });

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, init] = fetchMock.mock.calls[0]!;
    const body = JSON.parse(String((init as RequestInit).body));
    expect(body).toMatchObject({
      api_key: TEST_KEY,
      event: 'unit_test_event',
      distinct_id: 'test-install-id',
    });
    expect(body.properties).toMatchObject({
      source: 'unit-test',
    });
  });

  it('does not send remote events without a configured project key', async () => {
    delete process.env.POSTHOG_API_KEY;
    vi.resetModules();
    const { TelemetryEmitter } = await import('../../src/main/telemetry');
    const tel = new TelemetryEmitter({ userDataPath: tmpDir, mode: 'remote' });

    tel.increment('daemon_crash_count', 1);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
