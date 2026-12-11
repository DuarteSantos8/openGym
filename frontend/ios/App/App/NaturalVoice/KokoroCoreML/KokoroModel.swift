// Modified by openGym: iOS 16 availability; multi-bucket model loading (5s/10s/15s) with dynamic slot discovery.
import CoreML
import Foundation

/// CoreML wrapper for Kokoro-82M end-to-end TTS inference.
///
/// Loads all available pre-compiled CoreML buckets (`kokoro_5s`, optional `kokoro_10s`, `kokoro_15s`, `kokoro`)
/// that run the full pipeline (BERT -> duration -> alignment -> prosody -> decoder) in one CoreML call.
@available(iOS 16.0, *)
class KokoroNetwork {

    struct Bucket {
        let name: String
        let tokenBudget: Int
        let hardCapTokens: Int
        let inputSlots: Int
        let model: MLModel
    }

    private let buckets: [Bucket]

    var maxTokenBudget: Int { buckets.last?.tokenBudget ?? 56 }
    var maxHardCapTokens: Int { buckets.last?.hardCapTokens ?? 64 }
    var maxInputSlots: Int { buckets.last?.inputSlots ?? 128 }

    /// Load all available E2E CoreML buckets from cache directory.
    init(directory: URL, computeUnits: MLComputeUnits = .all) throws {
        let config = MLModelConfiguration()
        config.computeUnits = CoreMLComputeUnitsResolver.resolved(default: computeUnits)

        let candidates: [(name: String, budget: Int, cap: Int, defaultSlots: Int)] = [
            ("kokoro_5s", 56, 64, 128),
            ("kokoro_10s", 112, 120, 256),
            ("kokoro_15s", 168, 180, 384),
            ("kokoro", 120, 128, 128),
        ]
        var loaded: [Bucket] = []
        for c in candidates {
            let url = directory.appendingPathComponent("\(c.name).mlmodelc", isDirectory: true)
            if FileManager.default.fileExists(atPath: url.path) {
                let model = try MLModel(contentsOf: url, configuration: config)
                let shape = model.modelDescription.inputDescriptionsByName["input_ids"]?.multiArrayConstraint?.shape
                let slots = shape?.last?.intValue ?? c.defaultSlots
                loaded.append(Bucket(name: c.name, tokenBudget: min(c.budget, slots - 2), hardCapTokens: min(c.cap, slots), inputSlots: slots, model: model))
            }
        }

        guard !loaded.isEmpty else {
            throw AudioModelError.modelLoadFailed(
                modelId: "kokoro",
                reason: "No Kokoro E2E model found in \(directory.path)")
        }
        buckets = loaded.sorted { $0.hardCapTokens < $1.hardCapTokens }
    }

    /// Picks the smallest bucket whose capacity fits `tokenCount`, else the largest available bucket.
    func bucket(for tokenCount: Int) -> Bucket {
        buckets.first(where: { tokenCount <= $0.hardCapTokens }) ?? buckets.last!
    }

    // MARK: - E2E Inference

    struct E2EOutput {
        let audio: MLMultiArray
        let audioLengthSamples: Int
        let predDur: MLMultiArray
    }

    func predictE2E(
        bucket: Bucket,
        inputIds: MLMultiArray,
        attentionMask: MLMultiArray,
        refS: MLMultiArray,
        speed: MLMultiArray? = nil
    ) throws -> E2EOutput {
        let randomPhases = try MLMultiArray(shape: [1, 9], dataType: .float32)
        for i in 0..<9 { randomPhases[i] = NSNumber(value: Float.random(in: 0..<1)) }

        let speedInput = speed ?? {
            let s = try! MLMultiArray(shape: [1], dataType: .float32)
            s[0] = NSNumber(value: Float(1.0))
            return s
        }()

        let dict: [String: MLFeatureValue] = [
            "input_ids": MLFeatureValue(multiArray: inputIds),
            "attention_mask": MLFeatureValue(multiArray: attentionMask),
            "ref_s": MLFeatureValue(multiArray: refS),
            "random_phases": MLFeatureValue(multiArray: randomPhases),
            "speed": MLFeatureValue(multiArray: speedInput),
        ]

        let input = try MLDictionaryFeatureProvider(dictionary: dict)
        let output = try bucket.model.prediction(from: input)

        guard let audio = output.featureValue(for: "audio")?.multiArrayValue,
              let audioLen = output.featureValue(for: "audio_length_samples")?.multiArrayValue,
              let predDur = output.featureValue(for: "pred_dur")?.multiArrayValue else {
            throw AudioModelError.inferenceFailed(
                operation: "kokoro-e2e", reason: "Missing output tensors")
        }

        let lengthSamples: Int
        if audioLen.dataType == .float16 {
            lengthSamples = Int(Float(audioLen.dataPointer.assumingMemoryBound(to: Float16.self).pointee))
        } else if audioLen.dataType == .int32 {
            lengthSamples = Int(audioLen.dataPointer.assumingMemoryBound(to: Int32.self).pointee)
        } else {
            lengthSamples = Int(audioLen.dataPointer.assumingMemoryBound(to: Float.self).pointee)
        }

        return E2EOutput(audio: audio, audioLengthSamples: lengthSamples, predDur: predDur)
    }
}
