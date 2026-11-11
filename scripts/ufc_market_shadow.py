"""Entry point for the isolated prospective UFC market-correction worker."""
from pathlib import Path
import sys
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/"src"))
from hoopsedge.ufc_shadow.worker import main
if __name__ == "__main__": main(ROOT)
