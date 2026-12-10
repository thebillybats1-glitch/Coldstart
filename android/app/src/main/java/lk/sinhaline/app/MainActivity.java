package lk.sinhaline.app;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import lk.sinhaline.app.stt.SinhalineOfflineSttPlugin;
import lk.sinhaline.app.translate.SinhalineOfflineTranslatePlugin;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SinhalineOfflineSttPlugin.class);
        registerPlugin(SinhalineOfflineTranslatePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
