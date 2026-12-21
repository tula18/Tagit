import ExpoModulesCore
import Foundation

/// Low Power Mode state for the scan screen (blurred camera panels switch off while it is on).
public class TagitPowerModeModule: Module {
  private var observer: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("TagitPowerMode")
    Events("onChange")

    Function("isPowerSaveMode") { () -> Bool in
      ProcessInfo.processInfo.isLowPowerModeEnabled
    }

    OnStartObserving {
      self.observer = NotificationCenter.default.addObserver(
        forName: Notification.Name.NSProcessInfoPowerStateDidChange, object: nil, queue: .main
      ) { [weak self] _ in
        self?.sendEvent("onChange", ["powerSaveMode": ProcessInfo.processInfo.isLowPowerModeEnabled])
      }
    }

    OnStopObserving {
      if let o = self.observer { NotificationCenter.default.removeObserver(o) }
      self.observer = nil
    }
  }
}
