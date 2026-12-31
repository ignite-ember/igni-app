import AVFoundation
import Foundation

// Runs the recogniser over a sound file, as the microphone would give it:
//   clients/apple/check.sh          what it hears of a spoken sentence
//   speech-check status             whether it needs a download first
// Needs no microphone, so it asks for no permission.

setvbuf(stdout, nil, _IOLBF, 0)
let arguments = CommandLine.arguments.dropFirst()
guard let recogniser = await Recognisers.pick(["en-US"]) else {
    print("unsupported")
    exit(3)
}
if arguments.first == "status" {
    print(await SpeechAssets.status())
    exit(0)
}
guard let path = arguments.first else { exit(2) }
let file = try AVAudioFile(forReading: URL(fileURLWithPath: path))
try await recogniser.prepare { print("downloading") }
nonisolated(unsafe) var changes = 0
nonisolated(unsafe) var last = ""
try await recogniser.start(heard: { changes += 1; last = $0 }, failed: { print("failed"); exit(1) })
var loudest: Float = 0
while file.framePosition < file.length {
    guard let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 2048) else { exit(1) }
    try file.read(into: buffer, frameCount: 2048)
    if buffer.frameLength == 0 { break }
    loudest = max(loudest, Microphone.loudness(of: buffer))
    recogniser.feed(buffer)
}
await recogniser.finish()
print("changes \(changes)")
print("loudest \(loudest)")
print("text \(last)")
