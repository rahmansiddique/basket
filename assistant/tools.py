import requests

BASE_URL = "http://localhost:3000/v1"


def list_items():
    response = requests.get(f"{BASE_URL}/items", timeout=5)
    response.raise_for_status()
    return response.json()["items"]

def add_item(name):
    response = requests.post(f"{BASE_URL}/items", json={"name":name}, timeout= 5)
    response.raise_for_status()
    return response.json()


if __name__ == "__main__":
    for item in list_items():
        if not item["bought"]:
            print(item["name"])