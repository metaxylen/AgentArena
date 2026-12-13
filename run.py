"""Start the demo app: python run.py, then open http://127.0.0.1:5000"""

from src.api import create_app
from src.api.config import Config

app = create_app()

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=Config.PORT, debug=False, threaded=True)
