package com.sparkleapp;

import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.res.TypedArray;
import android.view.ContextThemeWrapper;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;

/**
 * Startup guard.
 *
 * The launcher activity used to use a launch theme whose parent was the
 * androidx {@code Theme.SplashScreen}, which is not an AppCompat theme.
 * Capacitor's BridgeActivity extends AppCompatActivity, and AppCompat refuses
 * to inflate its sub-decor under a non-AppCompat theme, so the process died
 * with "You need to use a Theme.AppCompat theme (or descendant) with this
 * activity" right after the splash screen. These tests pin the theme contract
 * so a launch theme can never silently break the cold start again.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class MainActivityLaunchTest {

    private static boolean resolvesAppCompatAttributes(Context context) {
        TypedArray attrs = context.obtainStyledAttributes(new int[] { androidx.appcompat.R.attr.colorPrimary });
        try {
            return attrs.hasValue(0);
        } finally {
            attrs.recycle();
        }
    }

    @Test
    public void launcherThemeIsAppCompatCompatible() {
        Context base = RuntimeEnvironment.getApplication();
        Context themed = new ContextThemeWrapper(base, com.sparkleapp.R.style.AppTheme_NoActionBarLaunch);
        assertTrue("The launcher theme must resolve the AppCompat theme attributes",
                resolvesAppCompatAttributes(themed));
    }

    @Test
    public void mainActivityStartsWithoutThrowing() {
        try (ActivityController<MainActivity> controller = Robolectric.buildActivity(MainActivity.class)) {
            MainActivity activity = controller.setup().get();
            assertNotNull(activity);
        }
    }
}
