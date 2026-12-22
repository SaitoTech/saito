function stopMediaStream(stream) {
  for (const track of stream?.getTracks?.() || []) {
    try {
      track.stop?.();
    } catch (err) {
      console.error(err);
    }
  }
}

function cloneMediaStream(stream) {
  if (!stream) return null;
  const tracks = (stream.getTracks?.() || []).map((track) => (typeof track.clone === 'function' ? track.clone() : track));
  const MediaStreamCtor = globalThis.MediaStream;
  if (typeof MediaStreamCtor === 'function') return new MediaStreamCtor(tracks);
  return {
    getTracks: () => tracks.slice(),
    getVideoTracks: () => tracks.filter((track) => track.kind === 'video'),
    getAudioTracks: () => tracks.filter((track) => track.kind === 'audio'),
    removeTrack: (track) => {
      const index = tracks.indexOf(track);
      if (index >= 0) tracks.splice(index, 1);
    }
  };
}

function distributeCapture(stream, count) {
  if (!stream || count < 1) return [];
  if (count === 1) return [stream];
  const copies = [];
  for (let index = 0; index < count; index += 1) copies.push(cloneMediaStream(stream));
  stopMediaStream(stream);
  return copies;
}

function youtubeCaptureConstraints() {
  return {
    video: { frameRate: { ideal: 30, max: 30 } },
    audio: true,
    systemAudio: 'include',
    selfBrowserSurface: 'include',
    monitorTypeSurfaces: 'include'
  };
}

function twitterCaptureConstraints() {
  return {
    video: { width: { max: 1280 }, height: { max: 720 }, frameRate: { ideal: 30, max: 30 } },
    audio: true,
    systemAudio: 'include',
    selfBrowserSurface: 'include',
    monitorTypeSurfaces: 'include'
  };
}

function hlsCaptureConstraints({ youtube = false, twitter = false } = {}) {
  if (twitter) return twitterCaptureConstraints();
  if (youtube) return youtubeCaptureConstraints();
  return twitterCaptureConstraints();
}

function requestDisplayMedia(constraints) {
  const devices = globalThis.navigator?.mediaDevices;
  if (!devices?.getDisplayMedia) {
    return Promise.reject(Object.assign(new Error('This browser cannot share a screen.'), { name: 'NotSupportedError' }));
  }
  return devices.getDisplayMedia(constraints);
}

module.exports = {
  stopMediaStream,
  cloneMediaStream,
  distributeCapture,
  youtubeCaptureConstraints,
  twitterCaptureConstraints,
  hlsCaptureConstraints,
  requestDisplayMedia
};
