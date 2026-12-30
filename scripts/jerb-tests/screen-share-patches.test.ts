import {applyScreenShareViewerQualityChoice, applyScreenShareViewerDemand, clearScreenShareViewerDemand, resolveScreenSharePublicationVideoRequest} from '@app/features/voice/utils/ScreenShareSubscriptionPolicy';
import {resolveScreenShareLayering} from '@app/features/voice/utils/ScreenShareOptions';
import {computeVideoEncodings} from '@livekit-src/room/participant/publishUtils';
import {beforeEach, describe, expect, it, vi} from 'vitest';

vi.mock('@app/features/voice/engine/fluxer_voice/FluxerVoiceRoomRegistry', () => ({
	activeFluxerVoiceNativeScreenShare: () => null,
	isActiveRoomFluxerVoice: () => false,
}));
vi.mock('@app/features/voice/state/ActiveScreenShareSource', () => ({default: {}}));
vi.mock('@app/features/voice/state/FluxerVoiceSwitch', () => ({isFluxerVoiceSwitchOn: () => false}));
vi.mock('@app/features/voice/utils/GpuEncoderCapabilities', () => ({
	getH264HardwareProfilesSync: () => [],
	isWebCodecsH264HardwareAvailable: () => true,
}));
vi.mock('@fluxer/voice_client', () => ({capFluxerVoiceScreenFrameRate: (rate: number) => rate}));

const share1440p60 = {
	width: 2560,
	height: 1440,
	frameRate: 60 as const,
	maxBitrate: 9_000_000,
	bitrate: {ceilingBps: 9_000_000, chosenBps: null},
};

function layering(codec: 'h264' | 'vp8' | 'vp9' | 'av1' | 'h265', extra = {}) {
	return resolveScreenShareLayering({
		codec,
		svcSetting: undefined,
		hardwareEncoder: true,
		target: share1440p60,
		simulcastEnabled: true,
		...extra,
	} as Parameters<typeof resolveScreenShareLayering>[0]);
}

describe('P17: smaller stream for weak viewers', () => {
	it.each(['h264', 'vp8'] as const)('adds a 720p layer for %s', (codec) => {
		const result = layering(codec);
		expect(result.simulcast).toBe(true);
		expect(result.lowLayer).toMatchObject({width: 1280, height: 720, maxFramerate: 60});
		expect(result.lowLayer?.maxBitrate).toBeGreaterThanOrEqual(1_500_000);
		expect(result.lowLayer?.maxBitrate).toBeLessThanOrEqual(2_500_000);
	});

	it.each(['vp9', 'av1', 'h265'] as const)('leaves %s alone', (codec) => {
		expect(layering(codec)).toMatchObject({simulcast: false, lowLayer: null});
	});

	it('is off for a 720p share and when the setting is off', () => {
		expect(layering('h264', {target: {...share1440p60, width: 1280, height: 720}}).simulcast).toBe(false);
		expect(layering('h264', {simulcastEnabled: false}).simulcast).toBe(false);
	});

	it('makes LiveKit send two encodings, the small one at half size with its own bitrate', () => {
		const low = layering('h264').lowLayer;
		if (!low) throw new Error('no low layer');
		const encodings = computeVideoEncodings(true, 2560, 1440, {
			simulcast: true,
			videoCodec: 'h264',
			screenShareEncoding: {maxBitrate: 9_000_000, maxFramerate: 60, priority: 'high'},
			screenShareSimulcastLayers: [
				{width: low.width, height: low.height, encoding: {maxBitrate: low.maxBitrate, maxFramerate: low.maxFramerate}},
			],
		} as Parameters<typeof computeVideoEncodings>[3]);
		expect(encodings).toHaveLength(2);
		expect(encodings[0]).toMatchObject({rid: 'q', scaleResolutionDownBy: 2, maxBitrate: low.maxBitrate, maxFramerate: 60});
		expect(encodings[1]).toMatchObject({rid: 'h', scaleResolutionDownBy: 1, maxBitrate: 9_000_000, maxFramerate: 60});
	});
});

describe('P18: viewer picks the quality', () => {
	const LOW = 0;
	const HIGH = 2;
	const publication = () => ({
		trackSid: 'TR_1',
		isSubscribed: true,
		videoQuality: HIGH as 0 | 1 | 2,
		setVideoQuality: vi.fn(),
		setVideoDimensions: vi.fn(),
	});
	const demand = {label: 'share', viewerKey: 'tile', dimensions: {width: 640, height: 360}};

	beforeEach(() => clearScreenShareViewerDemand());

	it('Data saver pins the low layer and ignores the tile size', () => {
		const pub = publication();
		applyScreenShareViewerQualityChoice({publication: pub, label: 'share', choice: 'dataSaver'});
		applyScreenShareViewerDemand({publication: pub, ...demand});
		expect(pub.setVideoQuality).toHaveBeenLastCalledWith(LOW);
		expect(pub.setVideoDimensions).not.toHaveBeenCalled();
		expect(resolveScreenSharePublicationVideoRequest(pub, HIGH)).toEqual({operation: 'setVideoQuality', quality: LOW});
	});

	it('High keeps the full stream in a small tile', () => {
		const pub = publication();
		applyScreenShareViewerQualityChoice({publication: pub, label: 'share', choice: 'high'});
		applyScreenShareViewerDemand({publication: pub, ...demand});
		expect(pub.setVideoQuality).toHaveBeenLastCalledWith(HIGH);
		expect(pub.setVideoDimensions).not.toHaveBeenCalled();
	});

	it('Auto gives control back to the tile size', () => {
		const pub = publication();
		applyScreenShareViewerQualityChoice({publication: pub, label: 'share', choice: 'dataSaver'});
		applyScreenShareViewerDemand({publication: pub, ...demand});
		applyScreenShareViewerQualityChoice({publication: pub, label: 'share', choice: 'auto'});
		expect(pub.setVideoQuality).toHaveBeenLastCalledWith(HIGH);
		expect(pub.setVideoDimensions).toHaveBeenLastCalledWith({width: 640, height: 360});
	});
});
