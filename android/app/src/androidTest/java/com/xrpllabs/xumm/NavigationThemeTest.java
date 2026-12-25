package com.xrpllabs.xumm;

import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.rule.ActivityTestRule;

import com.facebook.react.devsupport.DevSettingsActivity;
import com.reactnativenavigation.options.Options;
import com.reactnativenavigation.options.params.ThemeColour;
import com.reactnativenavigation.viewcontrollers.bottomtabs.BottomTabsAnimator;
import com.reactnativenavigation.viewcontrollers.bottomtabs.BottomTabsPresenter;
import com.reactnativenavigation.views.bottomtabs.BottomTabs;
import com.reactnativenavigation.views.bottomtabs.BottomTabsContainer;

import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.Collections;

import static org.junit.Assert.assertEquals;

@RunWith(AndroidJUnit4.class)
public class NavigationThemeTest {
    @Rule public ActivityTestRule<DevSettingsActivity> activity = new ActivityTestRule<>(DevSettingsActivity.class);

    @Test public void systemChangeDoesNotCoverTheNextAppThemeWithThePreviousTabColour() {
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            BottomTabs tabs = new BottomTabs(activity.getActivity());
            BottomTabsContainer container = new BottomTabsContainer(activity.getActivity(), tabs);
            BottomTabsPresenter presenter = new BottomTabsPresenter(
                    Collections.emptyList(), new Options(), new BottomTabsAnimator());
            presenter.bindView(container, index -> {});

            // Android notifies the presenter before Xaman commits the new theme.
            Options previous = new Options();
            previous.bottomTabsOptions.backgroundColor = ThemeColour.Companion.of(Color.WHITE);
            presenter.onConfigurationChanged(previous);
            Options next = new Options();
            next.bottomTabsOptions.backgroundColor = ThemeColour.Companion.of(0xff030b36);
            presenter.applyOptions(next);

            assertEquals(0xff030b36, ((ColorDrawable) container.getBackground()).getColor());
            assertEquals(Color.TRANSPARENT, tabs.getDefaultBackgroundColor());
        });
    }
}
