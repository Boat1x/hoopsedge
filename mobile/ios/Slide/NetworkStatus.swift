import Network
import Observation

@MainActor @Observable
final class NetworkStatus {
    private(set) var connected = true
    @ObservationIgnored private let monitor = NWPathMonitor()
    init() {
        monitor.pathUpdateHandler = { [weak self] path in
            let connected = path.status == .satisfied
            Task { @MainActor [weak self] in self?.connected = connected }
        }
        monitor.start(queue: DispatchQueue(label: "com.slidepicks.connection"))
    }
    deinit { monitor.cancel() }
}
