import Toybox.Application;
import Toybox.Lang;
import Toybox.WatchUi;

class RandoPacerApp extends Application.AppBase {

    private var _view as RandoPacerView?;

    function initialize() {
        AppBase.initialize();
    }

    function getInitialView() {
        var view = new RandoPacerView();
        _view = view;
        return [view];
    }

    // New plan code or settings sent from the Garmin Connect app.
    function onSettingsChanged() as Void {
        var view = _view;
        if (view != null) {
            view.reloadSettings();
        }
        WatchUi.requestUpdate();
    }
}
