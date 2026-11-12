"""Forecast invariants for the exploratory architecture implementations."""
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "scripts/ufc/architecture_research"))
from benchmark import COMPACT, Neural, Tree, calibrate, predict_recipe, slope


class ArchitectureInvariants(unittest.TestCase):
    def setUp(self):
        rng = np.random.default_rng(23)
        n = 80
        self.frame = pd.DataFrame({
            "d_signal": rng.normal(size=n), "i_matchup": rng.normal(size=n),
            "c_rounds": rng.choice([3., 5.], n), "d_empty": np.zeros(n),
            "p_close": rng.uniform(.1, .9, n), "y": rng.integers(0, 2, n),
            "year": np.repeat([2019, 2020], n // 2),
            "date": np.repeat(["2019-06-01", "2020-06-01"], n // 2),
        })
        self.features = ["market_logit", "d_signal", "i_matchup", "c_rounds", "d_empty"]
        for name in COMPACT:
            self.frame[name] = rng.normal(size=n)

    def swap(self, frame):
        out = frame.copy()
        for name in out:
            if name.startswith(("d_", "i_")):
                out[name] = -out[name]
        out["p_close"] = 1 - out.p_close
        out["y"] = 1 - out.y
        return out

    def test_neural_forecasts_are_complementary(self):
        for kind in ["mlp", "tabm"]:
            with self.subTest(kind=kind):
                fit = Neural(kind, self.features, 8, 23).fit(self.frame, epochs=2)
                p = fit.predict(self.frame)
                self.assertEqual(p.shape, (80,))
                np.testing.assert_allclose(p + fit.predict(self.swap(self.frame)), 1, atol=2e-7)

    def test_tree_forecasts_are_complementary(self):
        fit = Tree(self.features, 3, 23).fit(self.frame)
        np.testing.assert_allclose(fit.predict(self.frame) + fit.predict(self.swap(self.frame)), 1, atol=1e-12)

    def test_offset_forecasts_are_complementary(self):
        p = predict_recipe("offset", [], {"penalty": 100}, self.frame, self.frame, 23)
        q = predict_recipe("offset", [], {"penalty": 100}, self.frame, self.swap(self.frame), 23)
        np.testing.assert_allclose(p + q, 1, atol=1e-12)

    def test_transform_is_fitted_only_on_training_rows(self):
        fit = Neural("mlp", self.features, 8, 23)
        fit.prepare(self.frame, fitting=True)
        old_scale, old_keep = fit.scale.copy(), fit.keep.copy()
        future = self.frame.copy()
        future["d_signal"], future["d_empty"] = 1e9, 1e9
        transformed = fit.prepare(future)
        np.testing.assert_array_equal(fit.scale, old_scale)
        np.testing.assert_array_equal(fit.keep, old_keep)
        self.assertFalse(fit.keep[-1])
        self.assertLessEqual(np.abs(transformed).max(), 10)

    def test_calibration_preserves_symmetry(self):
        a = slope(self.frame.y.to_numpy(), self.frame.p_close.to_numpy())
        self.assertTrue(.25 <= a <= 3)
        p = self.frame.p_close.to_numpy()
        np.testing.assert_allclose(calibrate(p, a) + calibrate(1-p, a), 1, atol=1e-12)

    def test_temporal_overlap_is_rejected_before_fitting(self):
        with self.assertRaises(AssertionError):
            predict_recipe("mlp", self.features, {"width": 8}, self.frame, self.frame, 23)


if __name__ == "__main__":
    unittest.main()
