import DeviceCheck
import ExpoModulesCore

/// Apple DeviceCheck token (bit0 = FREE_TRIAL_CONSUMED, bit1 = ABUSE_FLAG are read/written server-side).
/// The token is single-use per request and is sent to our server, which queries Apple's DeviceCheck API.
public class TagitDeviceCheckModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TagitDeviceCheck")

    /// False on the iOS Simulator and on devices without DeviceCheck support.
    Function("isSupported") { () -> Bool in
      DCDevice.current.isSupported
    }

    /// Base64 DeviceCheck token.
    AsyncFunction("generateToken") { (promise: Promise) in
      guard DCDevice.current.isSupported else {
        promise.reject("ERR_DEVICECHECK_UNSUPPORTED", "DeviceCheck is not supported on this device")
        return
      }
      DCDevice.current.generateToken { data, error in
        if let error = error {
          promise.reject("ERR_DEVICECHECK_TOKEN", error.localizedDescription)
        } else if let data = data {
          promise.resolve(data.base64EncodedString())
        } else {
          promise.reject("ERR_DEVICECHECK_TOKEN", "DeviceCheck returned no token")
        }
      }
    }
  }
}
