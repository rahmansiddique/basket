import json

import requests

import tools

TOOLS = [
    {
        "type" : "function",
        "function" : {
            "name" : "list_items",
            "description" : "Get every item on the shopping list, bought or not.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "add_item",
            "description": "Add one item to the shopping list.",
            "parameters": {
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": "A short item name, such as Butter"}
                },
                "required": ["name"],
            },
        },
    },
]


FUNCTIONS = {"list_items": tools.list_items, "add_item": tools.add_item}

INSTRUCTIONS = """You help plan shopping for meals.
Always call list_items first.
Items marked bought are already at home.
Never add something that is already on the list, bought or not.
Treat Egg and Eggs as the same item.
Add only the missing basic ingredients, one add_item call for each.
If the user says no to an item, accept it and move on.
Finish with one short sentence saying what you added."""


def chat(messages):
    response = requests.post(
    "http://localhost:11434/api/chat",
    json={
        "model": "qwen3.5:9b",
        "messages": messages,
        "tools": TOOLS,
        "think": True,
        "stream": False,
        "options": {"temperature": 0},
    },
    timeout=120,
)
    response.raise_for_status()
    return response.json()["message"]


def run(goal):
    messages = [
        {"role": "system", "content": INSTRUCTIONS},
        {"role": "user", "content": goal},
    ]
    for step in range(10):
        message = chat(messages)
        messages.append(message)

        calls = message.get("tool_calls")
        if not calls:
            return message["content"]

        for call in calls:
            name = call["function"]["name"]
            arguments = call["function"]["arguments"]
            print("tool:", name, arguments)

            if name == "add_item" and tools.already_on_list(arguments["name"]):
                result = "Already on the list, so not added. Is anything else missing?"
            elif name == "add_item" and input(f"Add {arguments['name']}? y/n ") != "y":
                result = "The user said no. Do not add it."
            else:
                result = FUNCTIONS[name](**arguments)

            messages.append(
                {"role": "tool", "tool_name": name, "content": json.dumps(result)}
            )

    return "Stopped: too many steps"


if __name__ == "__main__":
        print(run(input("What are you cooking? ")))