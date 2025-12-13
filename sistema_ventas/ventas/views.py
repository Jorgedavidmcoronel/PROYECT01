from django.shortcuts import render
from .models import Producto

def catalogo(request):
    # 1. Buscamos todos los productos en la BD
    productos = Producto.objects.all()
    
    # 2. Se los enviamos al HTML
    return render(request, 'catalogo.html', {'productos': productos})